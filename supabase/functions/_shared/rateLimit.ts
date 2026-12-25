type RateLimitResult = {
  allowed?: boolean;
  hits?: number;
  limit?: number;
  window_seconds?: number;
  reset_at?: string;
};

type RateLimitClient = {
  rpc: (name: string, args: Record<string, unknown>) => any;
};

export async function enforceRateLimit(
  supabase: RateLimitClient,
  subjectKey: string,
  action: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; resetAt?: string }> {
  const { data, error } = await supabase.rpc('consume_rate_limit_atomic', {
    p_subject_key: subjectKey,
    p_action: action,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error || !data) {
    console.error('[rate-limit] unavailable', { action, error });
    return { allowed: false };
  }
  return { allowed: data.allowed === true, resetAt: data.reset_at };
}

function isValidIp(value: string): boolean {
  const ip = value.trim().replace(/^\[|\]$/g, '');
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    return ip.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  if (!ip.includes(':') || !/^[0-9a-f:]+$/i.test(ip)) return false;
  try {
    new URL(`http://[${ip}]/`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Supabase's edge proxy appends its observed client address to X-Forwarded-For.
 * Prefer Cloudflare's edge-authored address when present; otherwise use the
 * right-most forwarded hop, never the client-controlled left-most value.
 * Do not trust X-Real-IP because it is commonly pass-through user input.
 */
export function getClientIp(req: Request): string {
  const cloudflareIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cloudflareIp && isValidIp(cloudflareIp)) return cloudflareIp;

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
    const observedIp = hops[hops.length - 1];
    if (observedIp && isValidIp(observedIp)) return observedIp;
  }

  return 'unknown';
}

async function hashSubject(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Applies independent user and trusted edge-IP limits. Limiter failures deny the request. */
export async function enforceRequestRateLimit(
  supabase: RateLimitClient,
  req: Request,
  userId: string,
  action: string,
  userLimit: number,
  windowSeconds: number,
  ipLimit = userLimit * 3,
): Promise<{ allowed: boolean; resetAt?: string }> {
  const userRate = await enforceRateLimit(supabase, userId, action, userLimit, windowSeconds);
  if (!userRate.allowed) return userRate;

  const ipHash = await hashSubject(getClientIp(req));
  const ipRate = await enforceRateLimit(supabase, `ip:${ipHash}`, `${action}:ip`, ipLimit, windowSeconds);
  if (!ipRate.allowed) return ipRate;
  return { allowed: true, resetAt: userRate.resetAt ?? ipRate.resetAt };
}

/** Applies a token/IP limit to unauthenticated bearer-link endpoints such as OBS overlay. */
export async function enforcePublicRateLimit(
  supabase: RateLimitClient,
  req: Request,
  subject: string,
  action: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; resetAt?: string }> {
  const subjectHash = await hashSubject(subject || 'missing-subject');
  const ipHash = await hashSubject(getClientIp(req));
  const subjectRate = await enforceRateLimit(supabase, `public:${subjectHash}`, action, limit, windowSeconds);
  if (!subjectRate.allowed) return subjectRate;
  const ipRate = await enforceRateLimit(supabase, `ip:${ipHash}`, `${action}:ip`, limit * 5, windowSeconds);
  if (!ipRate.allowed) return ipRate;
  return { allowed: true, resetAt: subjectRate.resetAt ?? ipRate.resetAt };
}
