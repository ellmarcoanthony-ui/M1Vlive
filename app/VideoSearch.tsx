import React from 'react';
import { View, TouchableOpacity, Text, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

export default function VideoSearch({ onClose }: { onClose: () => void }) {
  return (
    <View style={s.box}>
      <View style={s.bar}>
        <Text style={s.title}>Watch a video</Text>
        <TouchableOpacity onPress={onClose} style={s.closeBtn}>
          <Text style={s.closeText}>✕ Close</Text>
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
  box: { flex: 1, backgroundColor: '#000' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#111',
  },
  closeBtn: { padding: 4 },
  closeText: { color: '#fff', fontSize: 13 },
  title: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
