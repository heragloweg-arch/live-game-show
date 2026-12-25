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

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Account service is not configured' }, 503);

  const authorization = req.headers.get('Authorization') ?? '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json({ error: 'Unauthorized' }, 401);

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user || user.is_anonymous) {
    return json({ error: 'Valid signed-in account required' }, 401);
  }

  let body: { action?: string; confirmation?: string };
  try {
    body = await readJsonWithLimit<{ action?: string; confirmation?: string }>(req, 8 * 1024, 3000);
  } catch {
    return json({ error: 'Invalid or oversized JSON body' }, 400);
  }
  if (body.action !== 'delete_account' || body.confirmation !== 'DELETE_ACCOUNT') {
    return json({ error: 'تأكيد حذف الحساب غير صحيح.', code: 'CONFIRMATION_REQUIRED' }, 400);
  }

  const rate = await enforceRequestRateLimit(supabase, req, user.id, 'account:delete', 3, 3600, 6);
  if (!rate.allowed) {
    return json({ error: 'تم تجاوز محاولات حذف الحساب، حاول لاحقًا.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);
  }

  // The preparation RPC records progress and performs the data cleanup in one
  // transaction. If Auth deletion fails, the still-valid user can retry; the
  // RPC detects the completed cleanup and will not attempt it twice.
  const { error: cleanupError } = await supabase.rpc('prepare_account_deletion', {
    p_user_id: user.id,
  });
  if (cleanupError) {
    console.error('[account] deletion preparation failed', { userId: user.id, error: cleanupError });
    return json({ error: 'تعذر تجهيز بيانات الحساب للحذف. لم يتم إغلاق تسجيل الدخول.', code: 'DELETE_PREPARATION_FAILED' }, 500);
  }

  const { error: deleteError } = await supabase.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error('[account] auth deletion failed; retry is safe', { userId: user.id, error: deleteError });
    return json({ error: 'تم تجهيز حذف البيانات، لكن تعذر إغلاق تسجيل الدخول. أعد المحاولة؛ لن تتكرر عملية تنظيف البيانات.', code: 'AUTH_DELETE_RETRYABLE' }, 502);
  }

  // Auth is already deleted. A cleanup failure here leaves only the minimal
  // retry-state UUID row; it does not reverse or misreport the completed deletion.
  const { error: finalizeError } = await supabase.rpc('finalize_account_deletion', {
    p_user_id: user.id,
  });
  if (finalizeError) {
    console.error('[account] deletion state finalization deferred', { userId: user.id, error: finalizeError });
  }
  return json({ ok: true });
});
