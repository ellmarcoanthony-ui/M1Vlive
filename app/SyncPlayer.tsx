import React, { useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { useDataChannel } from '@livekit/react-native';

const HTML = `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#000}</style></head><body><div id="p"></div><script src="https://www.youtube.com/iframe_api"></script><script>
var pl,ok=false,q=null;
function post(o){window.ReactNativeWebView.postMessage(JSON.stringify(o));}
function onYouTubeIframeAPIReady(){pl=new YT.Player('p',{width:'100%',height:'100%',playerVars:{playsinline:1},events:{onReady:function(){ok=true;if(q){run(q);q=null;}},onStateChange:function(s){post({e:'s',s:s.data,t:pl.getCurrentTime()});}}});}
function run(m){if(!ok){q=m;return;}
if(m.c==='load')pl.loadVideoById(m.id,m.t||0);
if(m.c==='play'){pl.seekTo(m.t||0,true);pl.playVideo();}
if(m.c==='pause'){pl.seekTo(m.t||0,true);pl.pauseVideo();}
if(m.c==='time')post({e:'t',t:pl.getCurrentTime()});}
</script></body></html>`;

const enc = (o: object) => {
  const s = JSON.stringify(o);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 127;
  return a;
};
const dec = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return JSON.parse(s);
};
const getId = (t: string) => {
  const m = t.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : /^[A-Za-z0-9_-]{11}$/.test(t.trim()) ? t.trim() : null;
};

export default function SyncPlayer({ isHost, open, onOpen, onClose }: { isHost: boolean; open: boolean; onOpen: () => void; onClose: () => void }) {
  const web = useRef<WebView>(null);
  const [link, setLink] = useState('');
  const curId = useRef('');
  const run = (m: object) => web.current?.injectJavaScript('run(' + JSON.stringify(m) + ');true;');
  const { send } = useDataChannel('sync', (msg: any) => {
    if (isHost) return;
    try {
      const m = dec(msg.payload);
      if (m.c === 'load') onOpen();
      run(m);
    } catch {}
  });
  const tell = (m: object) => {
    try { send(enc(m), { reliable: true }); } catch {}
  };
  const go = () => {
    const id = getId(link);
    if (!id) return;
    curId.current = id;
    const m = { c: 'load', id, t: 0 };
    run(m);
    tell(m);
  };
  const onMsg = (ev: any) => {
    if (!isHost) return;
    try {
      const m = JSON.parse(ev.nativeEvent.data);
      if (m.e === 's' && m.s === 1) tell({ c: 'play', t: m.t });
      if (m.e === 's' && m.s === 2) tell({ c: 'pause', t: m.t });
      if (m.e === 't' && curId.current) tell({ c: 'load', id: curId.current, t: m.t });
    } catch {}
  };

  return (
    <View style={open ? StyleSheet.absoluteFill : s.hidden}>
      <View style={s.bar}>
        {isHost ? (
          <>
            <TextInput style={s.input} placeholder="Paste a YouTube link" placeholderTextColor="#777" value={link} onChangeText={setLink} autoCapitalize="none" />
            <TouchableOpacity style={s.btn} onPress={go}><Text style={s.t}>Play for all</Text></TouchableOpacity>
            <TouchableOpacity style={s.btn} onPress={() => run({ c: 'time' })}><Text style={s.t}>Sync</Text></TouchableOpacity>
          </>
        ) : (
          <Text style={[s.t, { flex: 1 }]}>The host controls the video</Text>
        )}
        <TouchableOpacity style={s.btn} onPress={onClose}><Text style={s.t}>Close</Text></TouchableOpacity>
      </View>
      <WebView ref={web} originWhitelist={['*']} source={{ html: HTML, baseUrl: 'https://www.youtube.com' }} style={{ flex: 1, backgroundColor: '#000' }} allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false} javaScriptEnabled domStorageEnabled onMessage={onMsg} />
    </View>
  );
}

const s = StyleSheet.create({
  hidden: { display: 'none' },
  bar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111', padding: 6 },
  input: { flex: 1, backgroundColor: '#1b1b1e', color: '#fff', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  btn: { backgroundColor: '#e5201c', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, marginLeft: 6 },
  t: { color: '#fff', fontSize: 13 },
});
