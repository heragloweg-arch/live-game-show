/**
 * Daily Challenge + Streak
 * actions: get_today | submit | get_streak
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

/** Game day in MENA (Asia/Riyadh) — not raw UTC */
function gameDayMena(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { normalizeArabic } from '../_shared/arabic.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';
import { calculateScore, DEFAULT_SCORING } from '../_shared/scoring.ts';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function todayUTC(): string {
  return gameDayMena();
}

function yesterdayOf(dateStr: string): string {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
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

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `daily:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);
    const day = todayUTC();

    if (action === 'get_today') {
      let { data: daily } = await supabase
        .from('daily_challenges')
        .select('*, challenge:challenges!inner(id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, active, qa_status)')
        .eq('challenge_date', day)
        .eq('challenge.active', true)
        .eq('challenge.qa_status', 'approved')
        .not('challenge.letter_pool', 'is', null)
        .not('challenge.max_length', 'is', null)
        .maybeSingle();

      if (!daily) {
        const { data: pool } = await supabase
          .from('challenges')
          .select('id')
          .eq('active', true)
          .eq('qa_status', 'approved')
          .not('letter_pool', 'is', null)
          .not('max_length', 'is', null)
          .limit(80);
        if (!pool?.length) return json({ error: 'No challenges' }, 500);
        // Deterministic pick by date
        let h = 0;
        for (let i = 0; i < day.length; i++) h = (h * 31 + day.charCodeAt(i)) >>> 0;
        const pick = pool[h % pool.length];
        const { data: inserted } = await supabase
          .from('daily_challenges')
          .upsert({
            challenge_date: day,
            challenge_id: pick.id,
            bonus_coins: 40,
            bonus_xp: 35,
          }, { onConflict: 'challenge_date' })
          .select('*, challenge:challenges!inner(id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, active, qa_status)')
          .single();
        daily = inserted;
      }

      const { data: choices } = await supabase
        .from('challenge_choices')
        .select('choice_id, label')
        .eq('challenge_id', daily.challenge_id);

      const { data: completion } = await supabase
        .from('daily_completions')
        .select('*')
        .eq('user_id', user.id)
        .eq('challenge_date', day)
        .maybeSingle();

      const streak = await getStreakRow(supabase, user.id);

      return json({
        date: day,
        completed: !!completion,
        completion,
        bonusCoins: daily.bonus_coins,
        bonusXp: daily.bonus_xp,
        challenge: {
          id: daily.challenge?.id ?? daily.challenge_id,
          type: daily.challenge?.type,
          subtype: daily.challenge?.subtype,
          prompt: daily.challenge?.prompt,
          difficulty: daily.challenge?.difficulty,
          timeLimitMs: daily.challenge?.time_limit_ms ?? 15000,
          letterPool: daily.challenge?.letter_pool,
          choices: choices?.map((c: any) => ({ id: c.choice_id, label: c.label })),
        },
        streak,
      });
    }

    if (action === 'submit') {
      const answer = String(body.answer ?? '');
      const { data: daily } = await supabase
        .from('daily_challenges')
        .select('*')
        .eq('challenge_date', day)
        .single();
      if (!daily) return json({ error: 'No daily challenge' }, 404);

      const normalized = normalizeArabic(answer);
      let correct = false;
      const { data: accepted } = await supabase
        .from('challenge_answers')
        .select('normalized_answer')
        .eq('challenge_id', daily.challenge_id);
      if (accepted?.length) {
        correct = accepted.some((a: any) => a.normalized_answer === normalized);
      }
      if (!correct) {
        const { data: choices } = await supabase
          .from('challenge_choices')
          .select('choice_id, label, is_correct')
          .eq('challenge_id', daily.challenge_id);
        correct = !!choices?.find(
          (c: any) =>
            c.is_correct &&
            (c.choice_id === answer || normalizeArabic(c.label) === normalized)
        );
      }

      const { data: ch } = await supabase
        .from('challenges')
        .select('type, difficulty, time_limit_ms')
        .eq('id', daily.challenge_id)
        .single();

      const score = calculateScore({
        outcome: correct ? 'correct' : 'wrong',
        responseTimeMs: body.responseTimeMs ?? 5000,
        timeLimitMs: ch?.time_limit_ms ?? 15000,
        difficulty: ch?.difficulty ?? 'normal',
        challengeType: ch?.type ?? 'knowledge',
        config: DEFAULT_SCORING,
      });

      const { data: atomic, error: atomicErr } = await supabase.rpc('complete_daily_atomic', {
        p_user_id: user.id,
        p_day: day,
        p_challenge_id: daily.challenge_id,
        p_outcome: correct ? 'correct' : 'wrong',
        p_points: score.total,
        p_bonus_coins: correct ? (daily.bonus_coins ?? 40) : 0,
        p_bonus_xp: correct ? (daily.bonus_xp ?? 35) : 0,
      });

      if (!atomicErr && atomic?.ok) {
        return json({
          ok: true,
          correct,
          points: score.total,
          alreadyCompleted: !!atomic.already,
          coins: atomic.coins,
          awarded: atomic.awarded,
          streak: { current: atomic.streak },
          multiplier: atomic.multiplier ?? 1,
        });
      }

      console.error('[daily] atomic completion failed; refusing non-atomic path', atomicErr?.message);
      return json({
        error: 'Daily completion is temporarily unavailable; retry without awarding a partial result.',
        code: 'DAILY_ATOMIC_UNAVAILABLE',
        retryable: true,
      }, 503);
    }

    if (action === 'get_pack') {
      const { data: ensuredPackId, error: ensureError } = await supabase.rpc('ensure_daily_pack_atomic', {
        p_day: day,
      });
      if (ensureError || !ensuredPackId) {
        console.error('[daily] ensure_daily_pack_atomic failed', ensureError?.message);
        return json({ error: 'تعذر تجهيز أسئلة اليوم الثلاثة.', code: 'DAILY_PACK_UNAVAILABLE' }, 503);
      }

      const { data: opened, error: openError } = await supabase.rpc('open_daily_pack', {
        p_user_id: user.id,
        p_pack_date: day,
      });
      if (openError || opened?.error || !opened?.pack || !Array.isArray(opened?.slots) || opened.slots.length !== 3) {
        console.error('[daily] open_daily_pack failed', openError?.message ?? opened?.error);
        return json({ error: 'حزمة اليوم غير مكتملة أو غير قابلة للعب.', code: 'DAILY_PACK_NOT_PLAYABLE' }, 503);
      }

      const { data: completed, error: completedError } = await supabase
        .from('daily_pack_completions')
        .select('slot_id,outcome,points')
        .eq('user_id', user.id)
        .eq('pack_id', ensuredPackId);
      if (completedError) {
        console.error('[daily] daily completions lookup failed', completedError.message);
        return json({ error: 'تعذر تحميل تقدمك اليومي.', code: 'DAILY_PROGRESS_UNAVAILABLE' }, 503);
      }

      return json({
        date: day,
        pack: opened.pack,
        slots: opened.slots,
        completed: completed ?? [],
        streak: await getStreakRow(supabase, user.id),
      });
    }

    if (action === 'submit_slot') {
      const slotId = String(body.slotId ?? '');
      const answer = String(body.answer ?? '');
      const { data: slot } = await supabase.from('daily_pack_slots').select('*, pack:daily_packs!inner(pack_date,active), challenge:challenges(*)').eq('id', slotId).single();
      if (!slot || !slot.pack?.active || slot.pack.pack_date !== day) return json({ error: 'Daily slot unavailable' }, 404);
      const { data: existing } = await supabase.from('daily_pack_completions').select('*').eq('user_id', user.id).eq('slot_id', slotId).maybeSingle();
      if (existing) return json({ ok: true, alreadyCompleted: true, completion: existing });
      const normalized = normalizeArabic(answer);
      const { data: accepted } = await supabase.from('challenge_answers').select('normalized_answer').eq('challenge_id', slot.challenge_id);
      let correct = !!accepted?.some((a: any) => a.normalized_answer === normalized);
      if (!correct) {
        const { data: choices } = await supabase.from('challenge_choices').select('choice_id,label,is_correct').eq('challenge_id', slot.challenge_id);
        correct = !!choices?.some((c: any) => c.is_correct && (c.choice_id === answer || normalizeArabic(c.label) === normalized));
      }
      const score = calculateScore({ outcome: correct ? 'correct' : 'wrong', responseTimeMs: body.responseTimeMs ?? 5000, timeLimitMs: slot.challenge?.time_limit_ms ?? 15000, difficulty: slot.challenge?.difficulty ?? 'normal', challengeType: slot.challenge?.type ?? 'knowledge', config: DEFAULT_SCORING });
      const { data: atomic, error: atomicErr } = await supabase.rpc('complete_daily_pack_slot_atomic', {
        p_user_id: user.id, p_pack_id: slot.pack_id, p_slot_id: slotId,
        p_outcome: correct ? 'correct' : 'wrong', p_points: score.total,
      });
      if (atomicErr) return json({ error: 'تعذر تثبيت نتيجة التحدي، أعد المحاولة.', code: 'DAILY_RESULT_CONFLICT' }, 409);
      return json({ ok: true, correct, points: score.total, coinGain: atomic?.coinGain ?? 0, xpGain: atomic?.xpGain ?? 0,
        alreadyCompleted: !!atomic?.alreadyCompleted, packComplete: !!atomic?.packComplete,
        perfectPack: !!atomic?.perfectPack, correctCount: atomic?.correctCount ?? 0,
        completed: atomic?.completed ?? 1, streak: await getStreakRow(supabase, user.id) });
    }

    if (action === 'hint_state' || action === 'reveal_hint') {
      const slotId = String(body.slotId ?? '');
      if (!slotId) return json({ error: 'slotId required', code: 'DAILY_SLOT_REQUIRED' }, 400);

      const { data: hint, error: hintError } = await supabase.rpc('daily_pack_hint_atomic', {
        p_user_id: user.id,
        p_slot_id: slotId,
        p_action: action === 'hint_state' ? 'state' : 'reveal',
      });
      if (hintError) {
        const unavailable = /DAILY_SLOT_UNAVAILABLE|DAILY_ANSWER_KEY_UNAVAILABLE|DAILY_ANSWER_HINT_CONTRACT_INVALID/i.test(hintError.message);
        return json({
          error: unavailable ? 'المساعدة غير متاحة لهذا السؤال.' : 'تعذر تنفيذ المساعدة حالياً.',
          code: unavailable ? 'DAILY_HINT_UNAVAILABLE' : 'DAILY_HINT_FAILED',
        }, unavailable ? 409 : 503);
      }
      return json(hint ?? { status: 'unavailable' });
    }

    if (action === 'claim_ad_reward') {
      // Fail closed: client-side adsWatched/reward callbacks are forgeable. The
      // AdMob SSV webhook must persist a verified, one-time transaction before
      // an atomic claim endpoint can mint coins.
      return json({
        error: 'مكافأة الإعلان غير متاحة حتى اكتمال التحقق من AdMob SSV',
        code: 'AD_REWARD_SSV_REQUIRED',
      }, 503);
    }

    if (action === 'get_streak') {
      return json({ streak: await getStreakRow(supabase, user.id) });
    }

    if (action === 'complete_onboarding') {
      await supabase.from('profiles').update({ onboarding_done: true }).eq('id', user.id);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('[daily]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

async function getStreakRow(supabase: any, userId: string) {
  const { data } = await supabase.from('user_streaks').select('*').eq('user_id', userId).maybeSingle();
  return data ?? { user_id: userId, current_streak: 0, longest_streak: 0, last_daily_date: null };
}

async function updateStreak(supabase: any, userId: string, day: string) {
  const row = await getStreakRow(supabase, userId);
  let current = row.current_streak ?? 0;
  let longest = row.longest_streak ?? 0;
  const last = row.last_daily_date;

  if (last === day) {
    // already counted
  } else if (last && yesterdayOf(day) === last) {
    current += 1;
  } else {
    current = 1;
  }
  longest = Math.max(longest, current);

  await supabase.from('user_streaks').upsert({
    user_id: userId,
    current_streak: current,
    longest_streak: longest,
    last_daily_date: day,
    updated_at: new Date().toISOString(),
  });

  return { user_id: userId, current_streak: current, longest_streak: longest, last_daily_date: day };
}
