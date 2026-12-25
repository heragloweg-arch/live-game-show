const HIBP_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const HIBP_TIMEOUT_MS = 5_000;

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Privacy-preserving Pwned Passwords range check.
 * The password never leaves the device: only the first five SHA-1 hex chars
 * are sent, and the suffix is compared locally. Fail closed if the service
 * cannot be reached so a new/changed password is never silently unchecked.
 */
export async function assertPasswordNotBreached(password: string): Promise<void> {
  if (!password) throw new Error('أدخل كلمة المرور أولاً.');
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password));
  const hash = toHex(new Uint8Array(digest));
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HIBP_TIMEOUT_MS);
  try {
    const response = await fetch(`${HIBP_RANGE_URL}${prefix}`, {
      method: 'GET',
      headers: { 'Add-Padding': 'true' },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('BREACH_CHECK_UNAVAILABLE');
    const body = await response.text();
    const compromised = body.split(/\r?\n/).some((line) => {
      const [candidate, count] = line.trim().split(':');
      return candidate?.toUpperCase() === suffix && Number(count) > 0;
    });
    if (compromised) {
      throw new Error('PASSWORD_COMPROMISED');
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'PASSWORD_COMPROMISED') throw error;
    throw new Error('تعذر التحقق من أمان كلمة المرور الآن. تحقق من الاتصال وحاول مرة أخرى.');
  } finally {
    clearTimeout(timer);
  }
}
