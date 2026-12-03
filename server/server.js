// LiveKit token + moderation server.
// Hosting: set DATA_DIR to a persistent disk (e.g. /data) so bans and paid entries survive restarts.

const http = require('http');
const fs = require('fs');
const { google } = require('googleapis');
const { AccessToken, RoomServiceClient, TrackType } = require('livekit-server-sdk');

const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, HOST_CODE } = process.env;
const DATA_DIR = process.env.DATA_DIR || '.';
const PORT = Number(process.env.PORT || 3000);
fs.mkdirSync(DATA_DIR, { recursive: true });
const dataFile = (name) => `${DATA_DIR}/${name}`;
for (const k of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'HOST_CODE', 'PLAY_PACKAGE']) {
  if (!process.env[k]) { console.error(`Missing environment variable: ${k}`); process.exit(1); }
}
const MAX_GUESTS = 15;

const PLAY_PACKAGE = process.env.PLAY_PACKAGE;
const PLAY_PRODUCT = process.env.PLAY_PRODUCT || 'room_entry';
const ENTRY_HOURS = Number(process.env.ENTRY_HOURS || 4);
const play = google.androidpublisher({
  version: 'v3',
  auth: new google.auth.GoogleAuth({
    ...(process.env.GOOGLE_SA_JSON
      ? { credentials: JSON.parse(process.env.GOOGLE_SA_JSON) }
      : { keyFile: process.env.GOOGLE_SA_KEY }),
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  }),
});
const ENTRIES_FILE = dataFile('entries.json');
const entries = fs.existsSync(ENTRIES_FILE) ? JSON.parse(fs.readFileSync(ENTRIES_FILE, 'utf8')) : {};
const saveEntries = () => fs.writeFileSync(ENTRIES_FILE, JSON.stringify(entries));
const usedTokens = new Set();
const pendingTokens = new Set();

async function hasPaid(device, purchaseToken) {
  if ((entries[device] || 0) > Date.now()) return true;
  if (!purchaseToken || usedTokens.has(purchaseToken) || pendingTokens.has(purchaseToken)) return false;
  pendingTokens.add(purchaseToken);
  try {
    const params = { packageName: PLAY_PACKAGE, productId: PLAY_PRODUCT, token: purchaseToken };
    const { data } = await play.purchases.products.get(params);
    if (data.purchaseState !== 0 || data.consumptionState !== 0) {
      usedTokens.add(purchaseToken);
      return false;
    }
    entries[device] = Date.now() + ENTRY_HOURS * 3600 * 1000;
    saveEntries();
    usedTokens.add(purchaseToken);
    try {
      await play.purchases.products.consume(params);
    } catch (e) {
      console.error('Consume failed (entry still granted)', e.message);
    }
    return true;
  } catch (e) {
    console.error('Play verification failed', e.message);
    return false;
  } finally {
    pendingTokens.delete(purchaseToken);
  }
}
const rooms = new RoomServiceClient(LIVEKIT_URL.replace('wss://', 'https://'), LIVEKIT_API_KEY, LIVEKIT_API_SECRET);

const BANS_FILE = dataFile('bans.json');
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
    return 0;
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = (k) => url.searchParams.get(k);
    const hostCode = req.headers['x-host-code'];
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });

      if (url.pathname === '/token') {
        const room = q('room');
        const name = q('name') || 'Guest';
        let role = q('role') || 'viewer';

        if (role === 'host' && hostCode !== HOST_CODE) return send(res, 403, { error: 'bad host code' });

        const device = (q('device') || '').replace(/\W/g, '').slice(0, 40);
        if (!device) return send(res, 400, { error: 'missing device' });
        if (role !== 'host' && banned.has(device)) return send(res, 403, { error: 'banned' });

        let full = false;
        if (role === 'guest' && (await guestCount(room)) >= MAX_GUESTS) {
          role = 'viewer';
          full = true;
        }

        if (role === 'guest' && !(await hasPaid(device, q('purchase')))) {
          return send(res, 402, { error: 'payment_required' });
        }

        const identity = `${role}-${device}`;
        const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { identity, name });
        at.addGrant({
          roomJoin: true,
          room,
          canSubscribe: true,
          canPublish: role !== 'viewer',
          canPublishData: true,
        });
        return send(res, 200, { token: await at.toJwt(), role, full });
      }

      if (url.pathname === '/moderate' && req.method === 'POST') {
        if (hostCode !== HOST_CODE) return send(res, 403, { error: 'not the host' });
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

      if (url.pathname === '/report' && req.method === 'POST') {
        const file = dataFile('reports.json');
        const list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
        list.push({ time: new Date().toISOString(), room: q('room'), identity: q('identity'), reason: String(q('reason') || '').slice(0, 100) });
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
  .listen(PORT, () => console.log(`Server on :${PORT}`));
