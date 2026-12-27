import { createHmac, randomUUID } from 'node:crypto';

function base64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

function signAdminToken(apiKey, apiSecret) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url({ alg: 'HS256', typ: 'JWT' });
  const payload = base64url({
    iss: apiKey,
    sub: 'qaddaha-ci-smoke',
    nbf: now - 5,
    exp: now + 90,
    video: { roomCreate: true, roomAdmin: true, roomList: true },
  });
  const input = `${header}.${payload}`;
  const signature = createHmac('sha256', apiSecret).update(input).digest('base64url');
  return `${input}.${signature}`;
}

function normalizeServerUrl(value) {
  const url = new URL(value);
  if (url.protocol === 'wss:') url.protocol = 'https:';
  if (url.protocol === 'ws:') url.protocol = 'http:';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('LIVEKIT_URL must use TLS outside localhost');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

async function twirp(serverUrl, method, token, body) {
  const response = await fetch(`${serverUrl}/twirp/livekit.RoomService/${method}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`LiveKit ${method} failed with HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : {};
}

const liveKitUrl = process.env.LIVEKIT_URL;
const apiKey = process.env.LIVEKIT_API_KEY;
const apiSecret = process.env.LIVEKIT_API_SECRET;
if (!liveKitUrl || !apiKey || !apiSecret) {
  throw new Error('LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are required');
}

const serverUrl = normalizeServerUrl(liveKitUrl);
const token = signAdminToken(apiKey, apiSecret);
const roomName = `qaddaha-ci-smoke-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
let created = false;

try {
  const room = await twirp(serverUrl, 'CreateRoom', token, {
    name: roomName,
    emptyTimeout: 60,
    maxParticipants: 2,
  });
  if (room.name !== roomName) throw new Error('LiveKit returned a different room name');
  created = true;

  const listed = await twirp(serverUrl, 'ListRooms', token, { names: [roomName] });
  if (!Array.isArray(listed.rooms) || !listed.rooms.some((entry) => entry.name === roomName)) {
    throw new Error('LiveKit room was not visible after creation');
  }

  console.log(JSON.stringify({
    status: 'passed',
    test: 'livekit-control-plane',
    roomCreated: true,
    roomListed: true,
    tls: serverUrl.startsWith('https://'),
  }));
} finally {
  if (created) {
    await twirp(serverUrl, 'DeleteRoom', token, { room: roomName });
  }
}
