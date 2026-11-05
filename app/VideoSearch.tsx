import React from 'react';
import { View, TouchableOpacity, Text, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

export default function VideoSearch({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  if (!visible) return null;
  return (
    <View style={s.box} pointerEvents="box-none">
      <View style={s.bar}>
        <Text style={s.title}>Watch a video</Text>
        <TouchableOpacity onPress={onClose} style={s.closeBtn}>
          <Text style={s.closeText}>✕</Text>
        </TouchableOpacity>
      </View>
      <WebView
        source={{ uri: 'https://m.youtube.com' }}
        style={{ flex: 1 }}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
      />
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    position: 'absolute',
    right: 10,
    bottom: 90,
    width: 190,
    height: 260,
    backgroundColor: '#000',
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#333',
    zIndex: 50,
    elevation: 10,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: '#111',
  },
  closeBtn: { padding: 4 },
  closeText: { color: '#fff', fontSize: 14 },
  title: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
