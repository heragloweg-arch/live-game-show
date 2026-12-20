import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

serveWithCors(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !serviceKey) return json({ error: 'Service unavailable' }, 503);

    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Unauthorized' }, 401);

    const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user || user.is_anonymous) return json({ error: 'Valid signed-in account required' }, 401);

    const rate = await enforceRequestRateLimit(supabase, req, user.id, 'public-profiles:read', 60, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    const body = await readJsonWithLimit<{ ids?: unknown; limit?: unknown }>(req, 8 * 1024, 3000);
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : null;
    const limit = Math.min(Math.max(Number(body.limit) || 30, 1), 100);
    const { data, error } = await supabase.rpc('get_public_profiles', { p_ids: ids, p_limit: limit });
    if (error) return json({ error: 'تعذر تحميل الملفات العامة حالياً.', code: 'PUBLIC_PROFILES_FAILED' }, 500);
    return json({ profiles: data ?? [] });
  } catch (error) {
    console.error('[public-profiles]', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'تعذر تحميل الملفات العامة حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});
