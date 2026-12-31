/**
 * Investor / soft-launch metrics warehouse
 * actions: snapshot | rebuild_day | list_days | overview
 */
import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function dayBounds(day: string, offset = 0) {
  const base = new Date(`${day}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + offset);
  const start = base.toISOString().slice(0, 10);
  const endDate = new Date(base);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  return { start, end: endDate.toISOString().slice(0, 10) };
}

function menaDayStart(day: string, offset = 0) {
  const base = new Date(`${day}T00:00:00+03:00`);
  base.setUTCDate(base.getUTCDate() + offset);
  return base.toISOString();
}

function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * p) - 1));
  return values[index];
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

    const admins = (Deno.env.get('METRICS_ADMIN_IDS') || Deno.env.get('TOURNAMENT_ADMIN_IDS') || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    if (admins.length && !admins.includes(user.id)) {
      return json({ error: 'Admin only', code: 'FORBIDDEN' }, 403);
    }
    // If no admin list configured, still require auth but log warning (soft-launch)
    if (!admins.length) {
      return json({ error: 'Metrics locked until METRICS_ADMIN_IDS configured', code: 'ADMIN_REQUIRED' }, 503);
    }

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `metrics:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    if (action === 'overview') {
      const { count: profiles } = await supabase.from('profiles').select('*', { count: 'exact', head: true });
      const { count: matches } = await supabase.from('matches').select('*', { count: 'exact', head: true });
      const { count: finished } = await supabase
        .from('matches')
        .select('*', { count: 'exact', head: true })
        .in('status', ['MATCH_FINISHED', 'FINAL_RESULT']);
      const { count: rooms } = await supabase.from('rooms').select('*', { count: 'exact', head: true });
      const { count: coupleActive } = await supabase
        .from('couples')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'active');
      const { data: days } = await supabase
        .from('analytics_daily')
        .select('*')
        .order('day', { ascending: false })
        .limit(14);
      const { data: activeSeason, error: seasonError } = await supabase
        .from('seasons')
        .select('id,slug,title,starts_at,ends_at,reward_title')
        .eq('active', true)
        .lte('starts_at', new Date().toISOString())
        .gte('ends_at', new Date().toISOString())
        .order('starts_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (seasonError) return json({ error: 'تعذر قراءة الموسم النشط.', code: 'METRICS_SOURCE_ERROR' }, 500);

      const completion =
        matches && matches > 0 ? (finished ?? 0) / matches : null;

      const { count: mpFinished } = await supabase
        .from('matches')
        .select('*', { count: 'exact', head: true })
        .in('mode', ['1v1', 'couple', 'team'])
        .in('status', ['MATCH_FINISHED', 'FINAL_RESULT']);
      const northStar = {
        completedMultiplayerMatches: mpFinished ?? 0,
        definition: 'Completed multiplayer matches (1v1/couple/team)',
      };

      return json({
        overview: {
          northStar,
          totalUsers: profiles ?? 0,
          totalMatches: matches ?? 0,
          finishedMatches: finished ?? 0,
          matchCompletionRate: completion,
          rooms: rooms ?? 0,
          activeCouples: coupleActive ?? 0,
          activeSeason: activeSeason ?? null,
          qualityGates: {
            minMatchCompletionRate: 0.7,
            targetD1Retention: 0.25,
          },
        },
        last14Days: days ?? [],
        generatedAt: new Date().toISOString(),
      });
    }

    if (action === 'rebuild_day') {
      const day = typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day)
        ? body.day
        : new Date().toISOString().slice(0, 10);
      const start = `${day}T00:00:00.000Z`;
      const end = `${day}T23:59:59.999Z`;
      const { data: matches, error: matchesError } = await supabase
        .from('matches')
        .select('id,status,created_at,rematch_of,abandoned_at,termination_reason')
        .gte('created_at', start)
        .lte('created_at', end);
      if (matchesError) return json({ error: 'تعذر قراءة مصدر المقاييس.', code: 'METRICS_SOURCE_ERROR' }, 500);

      const matchRows = matches ?? [];
      const matchIds = matchRows.map((match) => match.id);
      const finishedStatuses = new Set(['MATCH_FINISHED', 'FINAL_RESULT']);
      const matchesFinished = matchRows.filter((match) => finishedStatuses.has(match.status)).length;
      let participants: Array<{ user_id: string | null }> = [];
      let answers: Array<{ outcome: string; response_time_ms: number | null }> = [];
      if (matchIds.length) {
        const [{ data: participantRows, error: participantsError }, { data: answerRows, error: answersError }] = await Promise.all([
          supabase.from('match_participants').select('user_id').in('match_id', matchIds),
          supabase.from('answer_submissions').select('outcome,response_time_ms').in('match_id', matchIds),
        ]);
        if (participantsError || answersError) {
          return json({ error: 'تعذر قراءة تفاصيل المقاييس.', code: 'METRICS_SOURCE_ERROR' }, 500);
        }
        participants = participantRows ?? [];
        answers = answerRows ?? [];
      }

      const answersSubmitted = answers.length;
      const answersCorrect = answers.filter((answer) => answer.outcome === 'correct').length;
      const answersWrong = answers.filter((answer) => answer.outcome === 'wrong').length;
      const responseTimes = answers
        .map((answer) => answer.response_time_ms)
        .filter((value): value is number => Number.isFinite(value))
        .sort((left, right) => left - right);
      const middle = Math.floor(responseTimes.length / 2);
      const medianResponseMs = responseTimes.length === 0
        ? null
        : Math.round(responseTimes.length % 2
          ? responseTimes[middle]
          : (responseTimes[middle - 1] + responseTimes[middle]) / 2);
      const matchesAbandoned = matchRows.filter((match) => Boolean(match.abandoned_at)).length;
      const dropRate = matchRows.length ? matchesAbandoned / matchRows.length : 0;
      const dau = new Set(participants.map((participant) => participant.user_id).filter(Boolean)).size;
      const p95ResponseMs = percentile(responseTimes, 0.95);
      const rematchRows = matchRows.filter((match) => Boolean(match.rematch_of));

      const cohortStart = menaDayStart(day, 0);
      const cohortEnd = menaDayStart(day, 1);
      const [{ data: newUsers }, { data: d1Cohort }, { data: d7Cohort }, { data: d14Cohort }, { data: openRows }] = await Promise.all([
        supabase.from('profiles').select('id', { count: 'exact' }).gte('created_at', cohortStart).lt('created_at', cohortEnd),
        supabase.from('profiles').select('id').gte('created_at', menaDayStart(day, -1)).lt('created_at', cohortStart),
        supabase.from('profiles').select('id').gte('created_at', menaDayStart(day, -7)).lt('created_at', menaDayStart(day, -6)),
        supabase.from('profiles').select('id').gte('created_at', menaDayStart(day, -14)).lt('created_at', menaDayStart(day, -13)),
        supabase.from('retention_opens').select('user_id,created_at,metadata').eq('surface', 'app_open').gte('created_at', cohortStart).lt('created_at', cohortEnd),
      ]);
      const openUsers = new Set((openRows ?? []).map((row: any) => row.user_id));
      const session2Counts = new Map<string, number>();
      for (const row of openRows ?? []) session2Counts.set(row.user_id, (session2Counts.get(row.user_id) ?? 0) + 1);
      const session2Users = [...session2Counts.values()].filter((count) => count >= 2).length;
      const cohortRate = (cohort: Array<{ id: string }> | null | undefined) => {
        const total = cohort?.length ?? 0;
        return { users: (cohort ?? []).filter((row) => openUsers.has(row.id)).length, total, rate: total ? (cohort ?? []).filter((row) => openUsers.has(row.id)).length / total : null };
      };
      const d1 = cohortRate(d1Cohort);
      const d7 = cohortRate(d7Cohort);
      const d14 = cohortRate(d14Cohort);
      const session2Rate = dau ? session2Users / dau : null;
      const row = {
        day,
        dau,
        matches_started: matchRows.length,
        matches_finished: matchesFinished,
        answers_submitted: answersSubmitted,
        answers_correct: answersCorrect,
        answers_wrong: answersWrong,
        p_correct: answersSubmitted ? answersCorrect / answersSubmitted : 0,
        median_response_ms: medianResponseMs,
        p95_response_ms: p95ResponseMs,
        match_abandonments: matchesAbandoned,
        drop_rate: dropRate,
        new_users: newUsers?.length ?? 0,
        d1_users: d1.users,
        d7_users: d7.users,
        d14_users: d14.users,
        d1_rate: d1.rate,
        d7_rate: d7.rate,
        d14_rate: d14.rate,
        session2_users: session2Users,
        session2_rate: session2Rate,
        rematch_attempts: rematchRows.length,
        rematch_completed: rematchRows.filter((match) => finishedStatuses.has(match.status)).length,
        rematch_rate: rematchRows.length ? rematchRows.filter((match) => finishedStatuses.has(match.status)).length / rematchRows.length : null,
        source: 'server',
        updated_at: new Date().toISOString(),
      };
      const { error: upsertError } = await supabase.from('analytics_daily').upsert(row, { onConflict: 'day' });
      if (upsertError) return json({ error: 'تعذر حفظ المقاييس.', code: 'METRICS_WRITE_ERROR' }, 500);
      return json({ ok: true, day, metrics: row });
    }

    if (action === 'ingest_day') {
      return json({
        error: 'Client aggregate ingestion is disabled; use rebuild_day.',
        code: 'SERVER_DERIVED_ONLY',
      }, 410);
    }

    if (action === 'snapshot') {
      // Build investor snapshot from server warehouse only; client retention is never authoritative.
      const { data: days } = await supabase.from('analytics_daily').select('*').order('day', { ascending: false }).limit(30);
      const label = body.label || `snapshot-${new Date().toISOString().slice(0, 10)}`;
      const payload = {
        clientFunnel: body.funnel || {},
        retention: { source: 'analytics_daily', latest: days?.[0] ?? null, days: days ?? [] },
        days: days ?? [],
        notes: body.notes || 'Soft-launch investor snapshot',
        at: new Date().toISOString(),
      };
      const { data, error } = await supabase.from('investor_snapshots').insert({
        label,
        payload,
      }).select().single();
      if (error) return json({ error: 'تعذر إتمام العملية حالياً.', code: 'DATABASE_ERROR' }, 500);
      return json({ ok: true, snapshot: data });
    }

    if (action === 'list_snapshots') {
      const { data } = await supabase
        .from('investor_snapshots')
        .select('id, label, created_at, payload')
        .order('created_at', { ascending: false })
        .limit(20);
      return json({ snapshots: data ?? [] });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});
