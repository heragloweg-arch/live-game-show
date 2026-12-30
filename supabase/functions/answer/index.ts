/**
 * Edge Function: answer
 * Server-authoritative answer validation + scoring + idempotency.
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { normalizeArabic } from '../_shared/arabic.ts';
import { calculateScore, DEFAULT_SCORING } from '../_shared/scoring.ts';
import { assertMatchParticipant, assertMatchNotFinished } from '../_shared/authz.ts';
import { validateAnswer } from '../_shared/answerValidator.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

class AnswerStateError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'AnswerStateError';
  }
}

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
    const rate = await enforceRequestRateLimit(supabase, req, user.id, 'answer', 60, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد المحاولات، حاول بعد قليل.', code: 'RATE_LIMITED' }, 429);

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const { matchId, roundId, requestId, answer, clientTimestamp } = body;

    if (body.action === 'spend_lifeline' && body.lifelineType === 'fifty_fifty') {
      if (!matchId || !roundId) return json({ error: 'matchId and roundId required' }, 400);
      const authz = await assertMatchParticipant(supabase, matchId, user.id);
      if (!authz.ok) return json({ error: authz.error }, authz.status);
      const { data: competitiveMatch } = await supabase.from('matches').select('mode').eq('id', matchId).maybeSingle();
      if (competitiveMatch?.mode === '1v1' || competitiveMatch?.mode === 'team') {
        return json({ error: 'المساعدات غير متاحة في المنافسات الرسمية.', code: 'LIFELINE_DISABLED_FOR_COMPETITIVE_MATCH' }, 403);
      }
      const { data: choices } = await supabase.from('challenge_choices').select('choice_id,is_correct').eq('challenge_id', (await supabase.from('rounds').select('challenge_id').eq('id', roundId).single()).data?.challenge_id);
      const wrong = (choices ?? []).filter((c: any) => !c.is_correct).map((c: any) => c.choice_id);
      const removed = wrong.slice(0, Math.max(0, Math.min(2, wrong.length)));
      const { data, error } = await supabase.rpc('spend_lifeline_fifty', { p_user_id: user.id, p_match_id: matchId, p_round_id: roundId, p_removed_choice_ids: removed });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (!matchId || !roundId || !requestId || answer === undefined) {
      return json({ error: 'Missing required fields: matchId, roundId, requestId, answer' }, 400);
    }

    // P0: must be participant + round belongs to match
    const authz = await assertMatchParticipant(supabase, matchId, user.id);
    if (!authz.ok) return json({ error: authz.error }, authz.status);
    const live = await assertMatchNotFinished(supabase, matchId);
    if (!live.ok) return json({ error: live.error }, live.status);

    // Already answered this round (unique round_id,user_id)
    const { data: prior } = await supabase
      .from('answer_submissions')
      .select('*')
      .eq('round_id', roundId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (prior) {
      if (prior.match_id !== matchId) return json({ error: 'Round does not belong to match' }, 403);
      return json({
        result: {
          requestId: prior.request_id,
          outcome: prior.outcome,
          points: prior.points,
          bonus: prior.bonus,
          serverValidatedAt: prior.server_validated_at,
          normalizedAnswer: prior.normalized_answer,
        },
        duplicate: true,
      });
    }


    // Idempotency
    const { data: existing } = await supabase
      .from('answer_submissions')
      .select('request_id, outcome, points, bonus, server_validated_at, normalized_answer')
      .eq('request_id', requestId)
      .eq('match_id', matchId)
      .eq('round_id', roundId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (existing) {
      return json({
        result: {
          requestId: existing.request_id,
          outcome: existing.outcome,
          points: existing.points,
          bonus: existing.bonus,
          serverValidatedAt: existing.server_validated_at,
          normalizedAnswer: existing.normalized_answer,
        },
        duplicate: true,
      });
    }

    // Load round + challenge
    const { data: round } = await supabase
      .from('rounds')
      .select('*, challenge:challenges(id, type, subtype, prompt, difficulty, time_limit_ms, validation_mode, validation_rules, letter_pool)')
      .eq('id', roundId)
      .single();

    if (!round) return json({ error: 'Round not found' }, 404);
    if (round.match_id !== matchId) return json({ error: 'Round does not belong to match' }, 403);
    if (round.status !== 'active') return json({ error: 'Round not active' }, 400);

    // Time check
    const now = new Date();
    if (round.server_end_at && now > new Date(round.server_end_at)) {
      const result = await persistAnswer(supabase, {
        requestId, matchId, roundId, userId: user.id,
        answer: String(answer), outcome: 'timeout', points: 0, bonus: 0,
        responseTimeMs: null, clientTimestamp, normalized: normalizeArabic(String(answer)),
      });
      return json({ result });
    }

    // Validate answer (exact + choice + open_speed rules)
    const normalized = normalizeArabic(String(answer));
    const chMeta = round.challenge || {};

    const { data: accepted } = await supabase
      .from('challenge_answers')
      .select('normalized_answer')
      .eq('challenge_id', round.challenge_id);

    const { data: choices } = await supabase
      .from('challenge_choices')
      .select('choice_id, label, is_correct')
      .eq('challenge_id', round.challenge_id);

    const verdict = validateAnswer({
      rawAnswer: String(answer),
      acceptedNormalized: (accepted || []).map((a: any) => a.normalized_answer).filter(Boolean),
      choices: choices || [],
      meta: {
        type: chMeta.type,
        subtype: chMeta.subtype,
        prompt: chMeta.prompt,
        validation_mode: chMeta.validation_mode,
        validation_rules: chMeta.validation_rules,
        letter_pool: chMeta.letter_pool,
      },
    });
    const isCorrect = verdict.correct;

    // Security audit trail (abuse / forensics)
    if (!isCorrect) {
      try {
        await supabase.from('security_events').insert({
          user_id: user.id,
          event_type: 'answer_wrong',
          meta: { matchId, roundId, method: verdict.method, reason: verdict.reason ?? null },
        });
      } catch { /* non-blocking */ }
    }

    const responseTimeMs = round.server_start_at
      ? Math.max(0, now.getTime() - new Date(round.server_start_at).getTime())
      : 5000;

    const { data: matchMeta } = await supabase.from('matches').select('mode').eq('id', matchId).maybeSingle();
    const enforcedTimeLimitMs = matchMeta?.mode === '1v1' || matchMeta?.mode === 'team'
      ? 15000
      : (round.challenge?.time_limit_ms ?? 20000);
    const score = calculateScore({
      outcome: isCorrect ? 'correct' : 'wrong',
      responseTimeMs,
      timeLimitMs: enforcedTimeLimitMs,
      difficulty: round.challenge?.difficulty ?? 'normal',
      challengeType: round.challenge?.type ?? 'knowledge',
      config: DEFAULT_SCORING,
    });

    const result = await persistAnswer(supabase, {
      requestId, matchId, roundId, userId: user.id,
      answer: String(answer), outcome: isCorrect ? 'correct' : 'wrong',
      points: score.points, bonus: score.bonus,
      responseTimeMs, clientTimestamp, normalized,
    });

    return json({ result });
  } catch (err) {
    if (err instanceof AnswerStateError) {
      const status = err.code === 'INVALID_ARGUMENT' ? 400 : err.code === 'MATCH_PARTICIPANT_REQUIRED' ? 403 : 409;
      return json({ error: 'تعذر تنفيذ الإجابة.', code: err.code || 'ANSWER_FAILED' }, status);
    }
    console.error('[answer]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function persistAnswer(supabase: any, opts: {
  requestId: string; matchId: string; roundId: string; userId: string;
  answer: string; outcome: string; points: number; bonus: number;
  responseTimeMs: number | null; clientTimestamp?: string; normalized: string;
}) {
  const { data, error } = await supabase.rpc('submit_answer_atomic', {
    p_request_id: opts.requestId,
    p_match_id: opts.matchId,
    p_round_id: opts.roundId,
    p_user_id: opts.userId,
    p_answer: opts.answer,
    p_normalized: opts.normalized,
    p_outcome: opts.outcome,
    p_points: opts.points,
    p_bonus: opts.bonus,
    p_response_time_ms: opts.responseTimeMs,
    p_client_timestamp: opts.clientTimestamp ?? null,
  });
  if (data?.accepted === false) {
    const code = String(data.code ?? 'ANSWER_REJECTED');
    const message = code === 'ROUND_CLOSED'
      ? 'انتهت هذه الجولة؛ لم يتم تسجيل الإجابة.'
      : code === 'MATCH_FINISHED'
        ? 'انتهت المباراة؛ لم يتم تسجيل الإجابة.'
        : code === 'MATCH_PARTICIPANT_REQUIRED'
          ? 'لست مشاركًا في هذه المباراة.'
          : code === 'REQUEST_ID_CONFLICT'
            ? 'معرّف الطلب مستخدم لإجابة أخرى.'
            : 'تعذر قبول الإجابة في حالة المباراة الحالية.';
    throw new AnswerStateError(code, message);
  }
  if (!error && data) {
    return {
      requestId: data.requestId ?? opts.requestId,
      outcome: data.outcome ?? opts.outcome,
      points: data.points ?? opts.points,
      bonus: data.bonus ?? opts.bonus,
      serverValidatedAt: new Date().toISOString(),
      normalizedAnswer: opts.normalized,
      duplicate: !!data.duplicate,
    };
  }
  throw new Error(`submit_answer_atomic failed: ${error?.message ?? 'empty RPC response'}`);
}
