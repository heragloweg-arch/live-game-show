# Qaddaha LiveKit Operations

## Token security

The `voice` Edge Function uses the shared `livekitToken.ts` signer. Tokens are HS256-signed with the server secret, limited to 60–3,600 seconds, bound to one room and identity, and carry explicit publish/subscribe grants. The secret never leaves the Edge Function.

The Deno regression suite verifies the JWT signature, room grants, expiry bounds, and rejection of unsafe identities.

## Connection lifecycle

`useLiveKitRoom` now tracks:

- `connecting`
- `connected`
- `reconnecting`
- `disconnected`
- `error`

The hook follows LiveKit's built-in reconnect events, resynchronizes participants after reconnection, invalidates stale concurrent connect attempts, and disconnects abandoned room instances.

## Required Supabase Edge Function secrets

- `LIVEKIT_URL`
- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`

Keep the API secret server-side. Never add it to Vite or Android public build variables.

## Optional real-server smoke test

Add the same three values as GitHub Actions secrets. CI then creates a temporary room, verifies it appears in `ListRooms`, and deletes it. This checks the LiveKit control plane and credentials without leaving test rooms behind.

Run locally with:

```sh
LIVEKIT_URL=... LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=... node scripts/livekit-control-plane-smoke.mjs
```

This is not a substitute for a real media-session test. Audio permission, microphone capture, speaker output, reconnect after Wi-Fi/mobile-data handoff, background/foreground recovery, and two-device call quality still require physical Android devices and a configured LiveKit server.
