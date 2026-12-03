// LiveKit token + moderation server.
// Setup:  npm i livekit-server-sdk googleapis
// Run:    LIVEKIT_URL=wss://YOUR-PROJECT.livekit.cloud LIVEKIT_API_KEY=xxx \
//         LIVEKIT_API_SECRET=yyy HOST_CODE=pick-a-secret \
//         PLAY_PACKAGE=com.yourname.liveapp GOOGLE_SA_KEY=./play-service-account.json node server.js
//         (optional: PLAY_PRODUCT=room_entry ENTRY_HOURS=4)
//
// APP SETUP: see README.md and setup.sh

const http = require('http');
const fs = require('fs');
const { google } = require('googleapis');
const { AccessToken, RoomServiceClient, TrackType } = require('livekit-server-sdk');

const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, HOST_CODE } = process.env;
const MAX_GUESTS = 15;

// ---- Paid entry (Google Play Billing) ----
// Guests pay once per visit. The server checks the purchase with Google, uses it up,
// and remembers the device as paid for ENTRY_HOURS, so a dropped connection can rejoin.
const PLAY_PACKAGE = process.env.PLAY_PACKAGE;
const PLAY_PRODUCT = process.env.PLAY_PRODUCT || 'room_entry';
const ENTRY_HOURS = Number(process.env.ENTRY_HOURS || 4);
const play = google.androidpublisher({
  version: 'v3',
  auth: new google.auth.GoogleAuth({
    keyFile: process.env.GOOGLE_SA_KEY,
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  }),
});
const ENTRIES_FILE = './entries.json';
const entries = fs.existsSync(ENTRIES_FILE) ? JSON.parse(fs.readFileSync(ENTRIES_FILE, 'utf8')) : {};
const saveEntries = () => fs.writeFileSync(ENTRIES_FILE, JSON.stringify(entries));
const usedTokens = new Set();

async function hasPaid(device, purchaseToken) {
  if ((entries[device] || 0) > Date.now()) return true;
  if (!purchaseToken || usedTokens.has(purchaseToken)) return false;
  usedTokens.add(purchaseToken);
  try {
    const params = { packageName: PLAY_PACKAGE, productId: PLAY_PRODUCT, token: purchaseToken };
    const { data } = await play.purchases.products.get(params);
    // purchaseState 0 = paid, consumptionState 0 = not used yet
    if (data.purchaseState !== 0 || data.consumptionState !== 0) return false;
    entries[device] = Date.now() + ENTRY_HOURS * 3600 * 1000;
    saveEntries();
    await play.purchases.products.consume(params); // lets the person buy again next visit
    return true;
  } catch (e) {
    console.error('Play verification failed', e.message);
    return false;
  }
}
const rooms = new RoomServiceClient(LIVEKIT_URL.replace('wss://', 'https://'), LIVEKIT_API_KEY, LIVEKIT_API_SECRET);

// Blocked devices survive server restarts (saved to bans.json).
const BANS_FILE = './bans.json';
const banned = new Set(fs.existsSync(BANS_FILE) ? JSON.parse(fs.readFileSync(BANS_FILE, 'utf8')) : []);
const saveBans = () => fs.writeFileSync(BANS_FILE, JSON.stringify([...banned]));

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function guestCount(room) {
  try {
    const people = await rooms.listParticipants(room);
    return people.filter((p) => p.identity.startsWith('guest-')).length;
  } catch {
    return 0; // room doesn't exist yet
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = (k) => url.searchParams.get(k);
    try {
      // ---- Join ----
      if (url.pathname === '/token') {
        const room = q('room');
        const name = q('name') || 'Guest';
        let role = q('role') || 'viewer';

        if (role === 'host' && q('code') !== HOST_CODE) return send(res, 403, { error: 'bad host code' });

        const device = (q('device') || '').replace(/\W/g, '').slice(0, 40);
        if (!device) return send(res, 400, { error: 'missing device' });
        if (role !== 'host' && banned.has(device)) return send(res, 403, { error: 'banned' });

        let full = false;
        if (role === 'guest' && (await guestCount(room)) >= MAX_GUESTS) {
          role = 'viewer'; // room is full: watch only
          full = true;
        }

        if (role === 'guest' && !(await hasPaid(device, q('purchase')))) {
          return send(res, 402, { error: 'payment_required' });
        }

        const identity = `${role}-${device}`; // stable per device, so a block sticks
        const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { identity, name });
        at.addGrant({
          roomJoin: true,
          room,
          canSubscribe: true,
          canPublish: role !== 'viewer',
          canPublishData: true, // chat + hearts
        });
        return send(res, 200, { token: await at.toJwt(), role, full });
      }

      // ---- Host moderation ----
      if (url.pathname === '/moderate' && req.method === 'POST') {
        if (q('code') !== HOST_CODE) return send(res, 403, { error: 'not the host' });
        const room = q('room');
        const identity = q('identity');
        if (!identity || identity.startsWith('host-')) return send(res, 400, { error: 'invalid target' });

        if (q('action') === 'ban') {
          banned.add(identity.split('-').slice(1).join('-'));
          saveBans();
          await rooms.removeParticipant(room, identity);
        } else if (q('action') === 'remove') {
          await rooms.removeParticipant(room, identity);
        } else if (q('action') === 'mute') {
          const p = await rooms.getParticipant(room, identity);
          for (const t of p.tracks) {
            if (t.type === TrackType.AUDIO) await rooms.mutePublishedTrack(room, identity, t.sid, true);
          }
        } else {
          return send(res, 400, { error: 'unknown action' });
        }
        return send(res, 200, { ok: true });
      }

      // ---- Reports from users (review reports.json; block people with /moderate) ----
      if (url.pathname === '/report' && req.method === 'POST') {
        const file = './reports.json';
        const list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
        list.push({ time: new Date().toISOString(), room: q('room'), identity: q('identity'), reason: q('reason') });
        fs.writeFileSync(file, JSON.stringify(list, null, 1));
        console.log('REPORT', q('identity'), q('reason'));
        return send(res, 200, { ok: true });
      }

      send(res, 404, { error: 'not found' });
    } catch (e) {
      console.error(e);
      send(res, 500, { error: 'server error' });
    }
  })
  .listen(3000, () => console.log('Server on :3000'));
