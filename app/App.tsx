import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, useWindowDimensions,
  StatusBar, ActivityIndicator, TextInput, SafeAreaView, Animated,
  KeyboardAvoidingView, Platform, Alert, Vibration, PermissionsAndroid,
} from 'react-native';
import {
  registerGlobals, AudioSession, LiveKitRoom, useTracks, useIsSpeaking,
  useRoomContext, useLocalParticipant,
  useChat, useDataChannel,
  VideoTrack, isTrackReference, TrackReferenceOrPlaceholder,
} from '@livekit/react-native';
import { Track } from 'livekit-client';
import * as SecureStore from 'expo-secure-store';
import {
  initConnection, endConnection, requestPurchase, purchaseUpdatedListener, purchaseErrorListener,
} from '@iaptic/react-native-iap';
import SyncPlayer from './SyncPlayer';
import SearchPanel from './SearchPanel';

registerGlobals();

// ---- CONFIG ---------------------------------------------------------------
const LIVEKIT_URL = 'wss://live-videos-pmy5lvba.livekit.cloud';
const TOKEN_SERVER = 'https://makeroomfor1.onrender.com';
const ROOM_NAME = 'm1vlive-room';
const TITLE = 'M1Vlive';
const MAX_GUESTS = 6;
const ENTRY_SKU = 'room_entry'; // consumable product, priced R5 in Play Console
// ---------------------------------------------------------------------------

type Role = 'host' | 'guest' | 'viewer';

export default function App() {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    AudioSession.startAudioSession();
    return () => { AudioSession.stopAudioSession(); };
  }, []);

  // A stable ID per install, so the host can block someone from rejoining.
  useEffect(() => {
    (async () => {
      let id = await SecureStore.getItemAsync('deviceId');
      if (!id) {
        id = Math.random().toString(36).slice(2) + Date.now().toString(36);
        await SecureStore.setItemAsync('deviceId', id);
      }
      setDeviceId(id);
    })();
  }, []);

  useEffect(() => {
    initConnection().catch(() => {});
    return () => { endConnection(); };
  }, []);

  const requestToken = (r: Role, purchase?: string) =>
    fetch(
      `${TOKEN_SERVER}/token?room=${ROOM_NAME}&name=${encodeURIComponent(name.trim())}&role=${r}&device=${deviceId}` +
        (purchase ? `&purchase=${encodeURIComponent(purchase)}` : ''),
      { headers: { 'x-host-code': code } }
    );

  // Opens the Google Play purchase sheet and resolves with the purchase token.
  const buyEntry = () =>
    new Promise<string>((resolve, reject) => {
      const done = (fn: () => void) => { ok.remove(); bad.remove(); fn(); };
      const ok = purchaseUpdatedListener((p) => {
        if (p.productId === ENTRY_SKU && p.purchaseToken) done(() => resolve(p.purchaseToken as string));
      });
      const bad = purchaseErrorListener((e) => done(() => reject(e)));
      requestPurchase({ skus: [ENTRY_SKU] }).catch((e) => done(() => reject(e)));
    });

  const join = async (r: Role) => {
    if (!name.trim()) { setError('Enter your name first.'); return; }
    if (!deviceId) return;
    try {
      setError(null);
      if (r !== 'viewer' && Platform.OS === 'android') {
        const got = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
        if (
          got['android.permission.CAMERA'] !== 'granted' ||
          got['android.permission.RECORD_AUDIO'] !== 'granted'
        ) {
          setError('Please allow the camera and microphone. If no question appears, open Settings > Apps > M1Vlive > Permissions.');
          return;
        }
      }
      let res = await requestToken(r);
      if (res.status === 402) {
        // Guests pay R5 to join: pay first, then ask again with the purchase.
        let purchase: string;
        try {
          purchase = await buyEntry();
        } catch {
          setError('The payment was not completed.');
          return;
        }
        res = await requestToken(r, purchase);
      }
      const data = await res.json();
      if (!res.ok) {
        setError(
          data.error === 'banned' ? 'You can no longer join this room.'
          : data.error === 'payment_required' ? 'We could not confirm your payment. Try again.'
          : 'That host code is not right.'
        );
        return;
      }
      if (data.full) Alert.alert('The room is full', 'You joined as a viewer. You have not been charged.');
      setRole(data.role);
      setToken(data.token);
    } catch {
      setError('Could not reach the token server.');
    }
  };

  if (!started && !token) return <Cover onStart={() => setStarted(true)} />;

  if (!token || !role) {
    return (
      <SafeAreaView style={s.join}>
        <StatusBar barStyle="light-content" />
        <Text style={s.joinTitle}>{TITLE}</Text>
        <TextInput
          style={s.input}
          placeholder="Your name"
          placeholderTextColor="#777"
          value={name}
          onChangeText={setName}
        />
        <TextInput
          style={s.input}
          placeholder="Host code (hosts only)"
          placeholderTextColor="#777"
          secureTextEntry
          value={code}
          onChangeText={setCode}
        />
        {error && <Text style={s.error}>{error}</Text>}
        <TouchableOpacity style={s.btn} onPress={() => join('guest')}>
          <Text style={s.btnText}>Join the room (R4 for 60 min)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btnGhost} onPress={() => join('viewer')}>
          <Text style={s.btnText}>Just watch</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btnGhost} onPress={() => join('host')}>
          <Text style={s.btnText}>Start as host</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const publishes = role !== 'viewer';
  return (
    <LiveKitRoom
      serverUrl={LIVEKIT_URL}
      token={token}
      connect
      audio={publishes}
      video={publishes}
      options={{ adaptiveStream: { pixelDensity: 'screen' }, dynacast: true }}
      onDisconnected={() => setToken(null)}
    >
      <RoomScreen isHost={role === 'host'} code={code} />
    </LiveKitRoom>
  );
}

function Cover({ onStart }: { onStart: () => void }) {
  const fade = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(24)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 900, useNativeDriver: true }),
      Animated.timing(rise, { toValue: 0, duration: 900, useNativeDriver: true }),
    ]).start();
  }, []);
  return (
    <SafeAreaView style={s.cover}>
      <StatusBar barStyle="light-content" />
      <Animated.View style={[s.coverCenter, { opacity: fade, transform: [{ translateY: rise }] }]}>
        <View style={s.logo}>
          <Text style={s.logoText}>M1</Text>
        </View>
        <Text style={s.coverTitle}>{TITLE}</Text>
        <Text style={s.coverTag}>Live feed cinema and video chat all in one.</Text>
      </Animated.View>
      <Animated.View style={{ opacity: fade }}>
        <TouchableOpacity style={s.btn} onPress={onStart}>
          <Text style={s.btnText}>Get started</Text>
        </TouchableOpacity>
      </Animated.View>
    </SafeAreaView>
  );
}

function RoomScreen({ isHost, code }: { isHost: boolean; code: string }) {
  const [videoOpen, setVideoOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const { width } = useWindowDimensions();
  const tracks = useTracks([
    { source: Track.Source.Camera, withPlaceholder: true },
    { source: Track.Source.ScreenShare, withPlaceholder: false },
  ]);
  const room = useRoomContext();
  const { isScreenShareEnabled } = useLocalParticipant();
  const toggleShare = async () => {
    try {
      const on = !isScreenShareEnabled;
      await room.localParticipant.setScreenShareEnabled(on);
      Alert.alert(on ? 'Screen share started' : 'Screen share stopped');
    } catch (e: any) {
      Alert.alert('Could not share the screen', String((e && e.message) || e));
    }
  };

  // Chat (LiveKit chat) and hearts (lightweight data messages)
  const { chatMessages, send: sendChat } = useChat();
  const [chatOpen, setChatOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [hearts, setHearts] = useState<Heart[]>([]);
  const heartId = useRef(0);

  const addHeart = () =>
    setHearts((h) => [...h.slice(-30), { id: heartId.current++, x: Math.random() * 40 }]);
  const { send: sendHeartData } = useDataChannel('heart', () => addHeart());

  const [pokedBy, setPokedBy] = useState<string | null>(null);
  const pokeTimer = useRef<any>(null);
  const { send: sendPokeData } = useDataChannel('poke', (msg: any) => {
    const who = msg?.from?.name || msg?.from?.identity || 'Someone';
    setPokedBy(who);
    Vibration.vibrate(300);
    clearTimeout(pokeTimer.current);
    pokeTimer.current = setTimeout(() => setPokedBy(null), 3500);
  });
  const poke = (t: TrackReferenceOrPlaceholder) => {
    const who = t.participant.name || t.participant.identity;
    try {
      sendPokeData(new Uint8Array([1]), { reliable: true, destinationIdentities: [t.participant.identity] });
      Alert.alert('Poked', `You poked ${who} \u{1F449}`);
    } catch {
      Alert.alert('Could not poke');
    }
  };

  const sendHeart = () => {
    addHeart(); // show it for yourself; others get it via the data channel
    sendHeartData(new Uint8Array([1]), { reliable: false });
  };
  const submitChat = () => {
    const text = draft.trim();
    if (!text) return;
    sendChat(text);
    setDraft('');
  };

  // Host moderation: long-press a guest tile
  const moderate = async (identity: string, action: 'mute' | 'remove' | 'ban') => {
    try {
      await fetch(
        `${TOKEN_SERVER}/moderate?room=${ROOM_NAME}&identity=${encodeURIComponent(identity)}&action=${action}`,
        { method: 'POST', headers: { 'x-host-code': code } }
      );
    } catch {
      Alert.alert('Could not reach the server');
    }
  };
  const openMenu = (t: TrackReferenceOrPlaceholder) => {
    const who = t.participant.name || t.participant.identity;
    const id = t.participant.identity;
    Alert.alert(who, undefined, [
      { text: 'Mute mic', onPress: () => moderate(id, 'mute') },
      {
        text: 'Remove…',
        onPress: () =>
          Alert.alert(`Remove ${who}?`, undefined, [
            { text: 'Remove', onPress: () => moderate(id, 'remove') },
            { text: 'Remove and block', style: 'destructive', onPress: () => moderate(id, 'ban') },
            { text: 'Cancel', style: 'cancel' },
          ]),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  // Everyone else: long-press a tile to report it to the host/owner.
  const report = async (t: TrackReferenceOrPlaceholder, reason: string) => {
    try {
      await fetch(
        `${TOKEN_SERVER}/report?room=${ROOM_NAME}&identity=${encodeURIComponent(t.participant.identity)}&reason=${reason}`,
        { method: 'POST' }
      );
      Alert.alert('Thanks', 'We received your report.');
    } catch {
      Alert.alert('Could not send the report');
    }
  };
  const openReport = (t: TrackReferenceOrPlaceholder) => {
    const who = t.participant.name || t.participant.identity;
    Alert.alert(`Report ${who}?`, undefined, [
      { text: 'Inappropriate content', onPress: () => report(t, 'inappropriate') },
      { text: 'Harassment or abuse', onPress: () => report(t, 'harassment') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const hostTrack = tracks.find((t) => t.source === Track.Source.Camera && t.participant.identity.startsWith('host'));
  const screenTrack = tracks.find((t) => t.source === Track.Source.ScreenShare && t.participant.identity.startsWith('host'));
  const topTrack = screenTrack && isTrackReference(screenTrack) ? screenTrack : hostTrack;
  const guests = tracks
    .filter((t) => t.source === Track.Source.Camera && t.participant.identity.startsWith('guest'))
    .slice(0, MAX_GUESTS);

  const gap = 6;
  const cols = 3;
  const tileW = (width - gap * (cols + 1)) / cols;

  return (
    <SafeAreaView style={s.root}>
      <StatusBar barStyle="light-content" />

      {/* Top half: host video */}
      <View style={s.top}>
        {topTrack && isTrackReference(topTrack) ? (
          <VideoTrack trackRef={topTrack} style={StyleSheet.absoluteFill} objectFit={topTrack === screenTrack ? 'contain' : 'cover'} />
        ) : (
          <View style={s.center}>
            <ActivityIndicator color="#888" />
            <Text style={s.waiting}>Waiting for the host</Text>
          </View>
        )}
        <View style={s.liveBadge}><Text style={s.liveText}>LIVE</Text></View>
        {/* DEBUG-LINE */}
        <Text style={s.debugLine}>
          screen: {screenTrack ? (isTrackReference(screenTrack) ? 'yes' : 'placeholder') : 'no'} | cam: {hostTrack ? 'yes' : 'no'}
        </Text>
        {pokedBy && (
          <View style={s.pokeBanner} pointerEvents="none">
            <Text style={s.pokeText}>{'\u{1F449}'} {pokedBy} poked you</Text>
          </View>
        )}
        {isHost && (
          <TouchableOpacity style={[s.pill, s.shareBtn]} onPress={toggleShare}>
            <Text style={s.pillText}>{isScreenShareEnabled ? 'Stop sharing' : 'Share screen'}</Text>
          </TouchableOpacity>
        )}

        <View style={s.chatOverlay} pointerEvents="none">
          {chatMessages.slice(-4).map((m, i) => (
            <Text key={`${m.timestamp}-${i}`} style={s.chatLine} numberOfLines={2}>
              <Text style={s.chatName}>{m.from?.name || m.from?.identity || 'Guest'}  </Text>
              {m.message}
            </Text>
          ))}
        </View>

        {hearts.map((h) => (
          <FloatingHeart
            key={h.id}
            x={h.x}
            onDone={() => setHearts((all) => all.filter((a) => a.id !== h.id))}
          />
        ))}

        <SyncPlayer isHost={isHost} open={videoOpen} onOpen={() => setVideoOpen(true)} onClose={() => setVideoOpen(false)} />
        {searchOpen && <SearchPanel onClose={() => setSearchOpen(false)} />}
        <View style={s.topBar}>
          <Text style={s.title}>{TITLE}</Text>
          <View style={s.row}>
            <TouchableOpacity style={s.pill} onPress={() => setChatOpen((o) => !o)}>
              <Text style={s.pillText}>{chatOpen ? 'Close' : 'Chat'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.pill, { marginLeft: 8 }]} onPress={sendHeart}>
              <Text>❤️</Text>
            </TouchableOpacity>
          
        <TouchableOpacity style={s.pill} onPress={() => setVideoOpen((v) => !v)}>
          <Text style={s.pillText}>📺</Text>
        </TouchableOpacity>
            <TouchableOpacity style={[s.pill, { marginLeft: 8 }]} onPress={() => setSearchOpen(true)}>
              <Text style={s.pillText}>🔍</Text>
            </TouchableOpacity>
      </View>
        </View>
      </View>

      {/* Bottom half: 15 guest cameras */}
      <View style={s.bottom}>
        <View style={s.roomHeader}>
          <Text style={s.roomLabel}>People in the room  (tap to poke)</Text>
          <Text style={s.roomLabel}>{guests.length} / {MAX_GUESTS}</Text>
        </View>
        <View style={[s.grid, { padding: gap / 2 }]}>
          {guests.map((t) => (
            <Tile
              key={t.participant.sid + t.source}
              trackRef={t}
              width={tileW}
              gap={gap}
              onPress={() => poke(t)}
              onLongPress={() => (isHost ? openMenu(t) : openReport(t))}
            />
          ))}
        </View>
      </View>

      {chatOpen && (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={s.chatBar}
        >
          <TextInput
            style={s.chatInput}
            placeholder="Say something"
            placeholderTextColor="#777"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={submitChat}
            returnKeyType="send"
            autoFocus
          />
          <TouchableOpacity style={s.sendBtn} onPress={submitChat}>
            <Text style={s.btnText}>Send</Text>
          </TouchableOpacity>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

type Heart = { id: number; x: number };

function FloatingHeart({ x, onDone }: { x: number; onDone: () => void }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(p, { toValue: 1, duration: 2200, useNativeDriver: true }).start(onDone);
  }, []);
  return (
    <Animated.Text
      style={{
        position: 'absolute',
        right: 16 + x,
        bottom: 56,
        fontSize: 26,
        opacity: p.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1, 0] }),
        transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [0, -180] }) }],
      }}
    >
      ❤️
    </Animated.Text>
  );
}

function Tile({ trackRef, width, gap, onLongPress, onPress }: { trackRef: TrackReferenceOrPlaceholder; width: number; gap: number; onLongPress?: () => void; onPress?: () => void }) {
  const speaking = useIsSpeaking(trackRef.participant);
  const name = trackRef.participant.name || trackRef.participant.identity;
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      onLongPress={onLongPress}
      style={[
        s.tile,
        { width, height: width * 1.4, margin: gap / 2 },
        speaking && s.tileSpeaking,
      ]}
    >
      {isTrackReference(trackRef) ? (
        <VideoTrack trackRef={trackRef} style={StyleSheet.absoluteFill} objectFit="cover" />
      ) : (
        <View style={s.avatar}><Text style={s.avatarText}>{name.charAt(0).toUpperCase()}</Text></View>
      )}
      <Text style={s.tileName} numberOfLines={1}>{name}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  cover: { flex: 1, backgroundColor: '#0b0b0d', padding: 24, justifyContent: 'space-between' },
  coverCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: { width: 124, height: 124, borderRadius: 30, backgroundColor: '#e5201c', alignItems: 'center', justifyContent: 'center' },
  logoText: { color: '#fff', fontSize: 58, fontWeight: '800', letterSpacing: -2 },
  coverTitle: { color: '#fff', fontSize: 28, fontWeight: '800', marginTop: 28, textAlign: 'center' },
  coverTag: { color: '#aaa', fontSize: 15, marginTop: 8, textAlign: 'center' },
  root: { flex: 1, backgroundColor: '#0b0b0d' },
  top: { flex: 1, backgroundColor: '#050506' },
  bottom: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  waiting: { color: '#888', marginTop: 8 },
  liveBadge: { position: 'absolute', top: 12, left: 12, backgroundColor: '#e5201c', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5 },
  liveText: { color: '#fff', fontWeight: '700' },
  topBar: { position: 'absolute', left: 16, right: 16, bottom: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  row: { flexDirection: 'row' },
  pill: { backgroundColor: 'rgba(30,30,32,0.9)', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  pillText: { color: '#fff' },
  debugLine: { position: 'absolute', top: 44, left: 12, color: '#ffd166', fontSize: 12 },
  pokeBanner: { position: 'absolute', top: 56, alignSelf: 'center', backgroundColor: 'rgba(229,32,28,0.95)', borderRadius: 24, paddingHorizontal: 18, paddingVertical: 10 },
  pokeText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  shareBtn: { position: 'absolute', top: 12, right: 12 },
  roomHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  roomLabel: { color: '#aaa', fontSize: 15 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: { backgroundColor: '#1b1b1e', borderRadius: 8, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', justifyContent: 'flex-end' },
  tileSpeaking: { borderColor: '#3ddc84' },
  tileName: { color: '#fff', fontSize: 11, padding: 4 },
  avatar: { position: 'absolute', top: '25%', alignSelf: 'center', width: 34, height: 34, borderRadius: 17, backgroundColor: '#333', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '600' },
  join: { flex: 1, backgroundColor: '#0b0b0d', padding: 24, justifyContent: 'center' },
  joinTitle: { color: '#fff', fontSize: 26, fontWeight: '700', marginBottom: 24 },
  input: { backgroundColor: '#1b1b1e', color: '#fff', borderRadius: 10, padding: 14, fontSize: 16, marginBottom: 12 },
  btn: { backgroundColor: '#e5201c', borderRadius: 10, padding: 14, alignItems: 'center', marginBottom: 10 },
  btnGhost: { backgroundColor: '#1b1b1e', borderRadius: 10, padding: 14, alignItems: 'center', marginBottom: 10 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  error: { color: '#ff6b6b', marginBottom: 12 },
  chatOverlay: { position: 'absolute', left: 16, right: 110, bottom: 56 },
  chatLine: { color: '#fff', fontSize: 13, marginTop: 3, textShadowColor: '#000', textShadowRadius: 4 },
  chatName: { fontWeight: '700', color: '#ffd166' },
  chatBar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', padding: 10, backgroundColor: '#141416' },
  chatInput: { flex: 1, backgroundColor: '#1b1b1e', color: '#fff', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, fontSize: 15 },
  sendBtn: { marginLeft: 8, backgroundColor: '#e5201c', borderRadius: 20, paddingHorizontal: 16, justifyContent: 'center' },
});
