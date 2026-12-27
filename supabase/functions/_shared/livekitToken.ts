export type LiveKitTokenOptions = {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name: string;
  roomName: string;
  canPublish: boolean;
  canSubscribe: boolean;
  ttlSeconds?: number;
};

function base64url(input: string | ArrayBuffer): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacSha256(secret: string, data: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
}

function validateIdentity(value: string, field: string): void {
  if (!value || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`INVALID_LIVEKIT_${field.toUpperCase()}`);
  }
}

export async function mintLiveKitToken(options: LiveKitTokenOptions): Promise<string> {
  if (!options.apiKey || !options.apiSecret) throw new Error('LIVEKIT_CREDENTIALS_MISSING');
  validateIdentity(options.identity, 'identity');
  validateIdentity(options.name, 'name');
  validateIdentity(options.roomName, 'room');

  const ttlSeconds = options.ttlSeconds ?? 3600;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 3600) {
    throw new Error('INVALID_LIVEKIT_TOKEN_TTL');
  }

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: options.apiKey,
    sub: options.identity,
    name: options.name,
    nbf: now - 5,
    exp: now + ttlSeconds,
    video: {
      roomJoin: true,
      room: options.roomName,
      canPublish: options.canPublish,
      canSubscribe: options.canSubscribe,
      canPublishData: true,
    },
    metadata: JSON.stringify({ role: options.canPublish ? 'host' : 'participant' }),
  };

  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64url(await hmacSha256(options.apiSecret, signingInput));
  return `${signingInput}.${signature}`;
}
