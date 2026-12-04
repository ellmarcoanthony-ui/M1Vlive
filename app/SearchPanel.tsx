import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

export default function SearchPanel({ onClose }: { onClose: () => void }) {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }]}>
      <View style={s.bar}>
        <Text style={s.t}>Search</Text>
        <TouchableOpacity style={s.btn} onPress={onClose}>
          <Text style={s.t}>Close</Text>
        </TouchableOpacity>
      </View>
      <WebView
        source={{ uri: 'https://www.google.com' }}
        style={{ flex: 1, backgroundColor: '#000' }}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
      />
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#111', padding: 6 },
  btn: { backgroundColor: '#e5201c', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  t: { color: '#fff', fontSize: 13 },
});
