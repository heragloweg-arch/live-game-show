import { mintLiveKitToken } from './livekitToken.ts';

function decodeBase64Url(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

Deno.test('LiveKit JWT signature and room grants are cryptographically valid', async () => {
  const secret = 'test-only-livekit-secret-32-characters';
  const now = Math.floor(Date.now() / 1000);
  const token = await mintLiveKitToken({
    apiKey: 'qaddaha-test-key',
    apiSecret: secret,
    identity: 'user-123',
    name: 'Player 123',
    roomName: 'qaddaha-room-456',
    canPublish: false,
    canSubscribe: true,
    ttlSeconds: 60,
  });

  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('JWT must have three segments');
  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
  if (header.alg !== 'HS256' || header.typ !== 'JWT') throw new Error('JWT header mismatch');
  if (payload.iss !== 'qaddaha-test-key' || payload.sub !== 'user-123') throw new Error('JWT identity claims mismatch');
  if (payload.video?.roomJoin !== true || payload.video?.room !== 'qaddaha-room-456') {
    throw new Error('LiveKit room grant mismatch');
  }
  if (payload.video?.canPublish !== false || payload.video?.canSubscribe !== true) {
    throw new Error('participant publish/subscribe grant mismatch');
  }
  if (payload.exp <= now || payload.exp > now + 60) throw new Error('JWT expiry is outside the requested TTL');
  if (payload.nbf > now) throw new Error('JWT not-before claim must tolerate small clock skew');
  if (token.includes(secret)) throw new Error('JWT must not disclose the API secret');

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    decodeBase64Url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new Error('JWT HMAC signature verification failed');
});

Deno.test('LiveKit token signer rejects missing credentials, unsafe identities and excessive TTL', async () => {
  const base = {
    apiKey: 'key',
    apiSecret: 'secret',
    identity: 'user-123',
    name: 'Player',
    roomName: 'room-1',
    canPublish: true,
    canSubscribe: true,
  };

  const invalidCases = [
    ['missing secret', { ...base, apiSecret: '' }],
    ['control character in identity', { ...base, identity: 'bad\\nidentity' }],
    ['empty room', { ...base, roomName: '' }],
    ['TTL above maximum', { ...base, ttlSeconds: 3601 }],
    ['TTL below minimum', { ...base, ttlSeconds: 30 }],
  ] as const;

  for (const [label, options] of invalidCases) {
    let rejected = false;
    try {
      await mintLiveKitToken(options);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error(`invalid LiveKit token options were accepted: ${label}`);
  }
});
