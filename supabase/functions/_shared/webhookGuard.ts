import { enforceRateLimit } from './rateLimit.ts';

type RateClient = { rpc: (name: string, args: Record<string, unknown>) => any };

export async function readJsonWithLimit<T>(req: Request, maxBytes: number, timeoutMs: number): Promise<T> {
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('BODY_TOO_LARGE');
  if (!req.body) throw new Error('EMPTY_BODY');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('BODY_READ_TIMEOUT');
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('BODY_READ_TIMEOUT')), remaining)),
    ]);
    if (result.done) break;
    total += result.value.byteLength;
    if (total > maxBytes) throw new Error('BODY_TOO_LARGE');
    chunks.push(result.value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(body)) as T;
}

export async function allowWebhookRequest(
  supabase: RateClient,
  req: Request,
  action: string,
  limit = 60,
  windowSeconds = 60,
): Promise<boolean> {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(forwarded));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const result = await enforceRateLimit(supabase, `webhook-ip:${hash}`, `webhook:${action}`, limit, windowSeconds);
  return result.allowed;
}
