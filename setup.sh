#!/bin/bash
# Run once in the Codespace terminal:  bash setup.sh
set -e
cd "$(dirname "$0")"

npx --yes create-expo-app@latest app --template blank-typescript --yes
cd app
npx expo install @livekit/react-native @livekit/react-native-webrtc livekit-client @livekit/react-native-expo-plugin @config-plugins/react-native-webrtc expo-secure-store
npm i @iaptic/react-native-iap@^13
cp ../App.tsx ./App.tsx
cp ../app.json ./app.json
cp ../eas.json ./eas.json
cd ..

mkdir -p server
cp server.js server/server.js
cd server
npm i livekit-server-sdk googleapis
cd ..
echo "Setup finished."
