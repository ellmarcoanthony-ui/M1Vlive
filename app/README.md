# Make Room for One

- `app/`    Expo (React Native) app
- `server/` Node token + moderation + Play-billing server

## Server environment variables
LIVEKIT_URL=wss://live-videos-pmy5lvba.livekit.cloud
LIVEKIT_API_KEY, LIVEKIT_API_SECRET   (LiveKit Cloud > Settings > Keys)
HOST_CODE            a secret only you know
PLAY_PACKAGE         must equal android.package in app/app.json
GOOGLE_SA_JSON       full text of the Play service-account JSON key
DATA_DIR=/data       mount a persistent disk here
(optional) PLAY_PRODUCT=room_entry  ENTRY_HOURS=4

Start command: `npm install` then `npm start`. Check `/health`.

## App
1. Set TOKEN_SERVER in app/App.tsx to your https server URL.
2. Set android.package in app/app.json.
3. `eas build -p android --profile preview`  (test APK)
4. `eas build -p android --profile production`  (Play bundle)
