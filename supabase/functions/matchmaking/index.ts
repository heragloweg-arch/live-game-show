/**
 * Edge Function: matchmaking
 * Real 1v1 matchmaking queue.
 *
 * Actions:
 *  join   { difficulty?, region? }
 *  cancel {}
 *  status {}  — check if matched
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

const MATCH_TIMEOUT_MS = 60000; // 60s search window

serveWithCors(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } }
    );

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Unauthorized' }, 401);

    const { data: { user }, error: authErr } = await supabase.auth.getUser(
      authHeader.replace('Bearer ', '')
    );
    if (authErr || !user) return json({ error: 'Invalid token' }, 401);

    // Ensure profile
    const { data: profile } = await supabase.from('profiles').select('id, username, avatar_url').eq('id', user.id).maybeSingle();
    if (!profile) {
      await supabase.from('profiles').insert({
        id: user.id,
        username: 'player_' + user.id.slice(0, 8),
        display_name: 'لاعب قدها',
      });
    }

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `matchmaking:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    if (action === 'join') {
      return await joinQueue(supabase, user, body.difficulty ?? 'normal', body.region ?? 'mena');
    }
    if (action === 'cancel') {
      const { data, error } = await supabase.rpc('cancel_matchmaking_atomic', {
        p_user_id: user.id,
      });
      if (error || !data?.status) {
        console.error('[matchmaking] atomic cancel failed', error ?? data);
        return json({ error: 'تعذر إلغاء البحث بأمان. حاول مرة أخرى.', code: 'CANCEL_UNAVAILABLE' }, 503);
      }
      if (data.status === 'matched') {
        return json({ status: 'matched', matchId: data.matchId, message: 'تم العثور على منافس بالفعل.' }, 409);
      }
      return json({ status: data.status });
    }
    if (action === 'status') {
      return await checkStatus(supabase, user.id);
    }

    return json({ error: 'Unknown action. Use join | cancel | status' }, 400);
  } catch (err) {
    console.error('[matchmaking]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function joinQueue(supabase: any, user: any, difficulty: string, region: string) {
  const normalizedDifficulty = ['easy', 'normal', 'hard'].includes(difficulty) ? difficulty : 'normal';
  const normalizedRegion = typeof region === 'string' && region.trim() ? region.trim().slice(0, 32) : 'mena';

  // One server-side transaction now owns queue insertion, opponent claim,
  // match creation, participants, rounds, and both queue state transitions.
  const { data, error } = await supabase.rpc('join_matchmaking_atomic', {
    p_user_id: user.id,
    p_region: normalizedRegion,
    p_difficulty: normalizedDifficulty,
  });

  if (error || !data || !['queued', 'matched'].includes(data.status)) {
    console.error('[matchmaking] atomic join failed', error ?? data);
    return json({ error: 'تعذر إتمام المطابقة بأمان. حاول مرة أخرى.' }, 503);
  }

  if (data.status === 'matched') {
    return json({ status: 'matched', matchId: data.matchId, alreadyMatched: !!data.alreadyMatched });
  }

  if (data.reason === 'NOT_ENOUGH_PLAYABLE_CHALLENGES') {
    return json({
      status: 'queued',
      message: 'نبحث عن منافس؛ سيتم بدء المباراة عند توفر خمس جولات معتمدة.',
      code: data.reason,
    });
  }

  return json({ status: 'queued', message: 'Waiting for opponent...' });
}

async function checkStatus(supabase: any, userId: string) {
  // Still in queue?
  const { data: queueRow } = await supabase
    .from('matchmaking_queue')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'queued')
    .maybeSingle();

  if (queueRow) {
    const waited = Date.now() - new Date(queueRow.enqueued_at).getTime();
    if (waited > MATCH_TIMEOUT_MS) {
      const { data: aiMatch, error: aiError } = await supabase.rpc('create_matchmaking_ai_fallback_atomic', {
        p_user_id: userId,
        p_difficulty: queueRow.difficulty ?? 'normal',
      });
      if (aiError || !aiMatch) {
        console.error('[matchmaking] atomic AI fallback failed', aiError ?? aiMatch);
        return json({ error: 'تعذر بدء مباراة الكمبيوتر بأمان. حاول مرة أخرى.' }, 503);
      }
      if (aiMatch.status === 'matched') {
        return json({
          status: 'matched',
          matchId: aiMatch.matchId,
          fallbackAi: true,
          message: 'لم نجد لاعباً متاحاً؛ بدأنا مباراة ضد خصم الكمبيوتر.',
        });
      }
      if (aiMatch.status === 'queued') {
        return json({
          status: 'queued',
          waitedMs: waited,
          retryAfterMs: aiMatch.retryAfterMs ?? 1500,
          code: aiMatch.reason,
        });
      }
      return json({ status: 'idle' });
    }
    return json({ status: 'queued', waitedMs: waited });
  }

  // Check if recently matched (participant in a VS/ROUND match created in last 30s)
  const { data: recent } = await supabase
    .from('match_participants')
    .select('match_id, matches!inner(id, status, created_at, mode)')
    .eq('user_id', userId)
    .eq('matches.mode', '1v1')
    .in('matches.status', ['VS', 'ROUND_STARTING', 'ROUND_ACTIVE'])
    .order('joined_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recent) {
    return json({ status: 'matched', matchId: recent.match_id });
  }

  return json({ status: 'idle' });
}
