/**
 * Edge Function: match — Phase A production lifecycle
 * Solo includes deterministic AI scoring. Finish settles XP + coins idempotently.
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { calculateScore, DEFAULT_SCORING } from '../_shared/scoring.ts';
import {
  assertMatchParticipant,
  assertMatchNotFinished,
} from '../_shared/authz.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';

// Direct 1v1 uses three groups × five approved questions, plus one bounded five-question tiebreak.
const TOTAL_ROUNDS = 15;
const SOLO_LEAF_QUESTIONS = 5;
const SOLO_REQUIRED_CORRECT = 4;
const WIN_COINS = 50;
const LOSS_COINS = 15;
const WIN_XP = 50;
const LOSS_XP = 20;

const AI_ACCURACY: Record<string, number> = { easy: 0.45, normal: 0.68, hard: 0.88 };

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

    await ensureProfile(supabase, user);
    await supabase.rpc('touch_player_presence', { p_user_id: user.id });
    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `match:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد عمليات المباراة، حاول بعد قليل.', code: 'RATE_LIMITED' }, 429);

    switch (action) {
      case 'create_solo':
        return await createSoloMatch(
          supabase,
          user,
          body.difficulty ?? 'normal',
          body.journeyBranch == null ? undefined : Number(body.journeyBranch),
          body.journeyLeaf == null ? undefined : Number(body.journeyLeaf),
          typeof body.format === 'string' ? body.format : 'mixed',
        );
      case 'solo_progress':
        return await getSoloProgress(supabase, user.id);
      case 'create_couple':
        return await createCoupleMatch(supabase, user, body.difficulty ?? 'normal');
      case 'create_invite':
        return await createMatchInvite(supabase, user, body.difficulty ?? 'normal', body.toUser);
      case 'list_direct_players':
        return await listDirectPlayers(supabase, user.id);
      case 'respond_invite':
        return await respondToInvite(supabase, user.id, String(body.token ?? ''), body.response);
      case 'accept_invite':
        return await acceptMatchInvite(supabase, user, body.token);
      case 'create_1v1':
        // Public create_1v1 requires invite token (anti-abuse)
        if (!body.inviteToken) {
          return json({ error: 'استخدم دعوة 1v1 (inviteToken) أو matchmaking', code: 'INVITE_REQUIRED' }, 403);
        }
        return await acceptMatchInvite(supabase, user, body.inviteToken);
      case 'rematch':
        return await createRematch(supabase, user, String(body.matchId ?? ''), String(body.difficulty ?? 'normal'));
      case 'get':
        return await getMatch(supabase, body.matchId, user.id);
      case 'start_round':
        return await startRound(supabase, body.matchId, user.id);
      case 'next_round':
        return await nextRound(supabase, body.matchId, user.id);
      case 'abandon':
        return await abandonMatch(supabase, body.matchId, user.id, String(body.reason ?? 'navigation'));
      case 'finish':
        return await finishMatch(supabase, body.matchId, user.id);
      case 'settle':
        return await finishMatch(supabase, body.matchId, user.id);
      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (err) {
    console.error('[match]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function hash01(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

async function ensureProfile(supabase: any, user: any) {
  const { data } = await supabase.from('profiles').select('id').eq('id', user.id).maybeSingle();
  if (!data) {
    await supabase.from('profiles').insert({
      id: user.id,
      username: user.user_metadata?.username ?? 'player_' + user.id.slice(0, 8),
      display_name: user.user_metadata?.display_name ?? 'لاعب قدها',
    });
  }
}

type Difficulty = 'easy' | 'normal' | 'hard';

function soloDifficultyPlan(branch?: number, leaf?: number): Difficulty[] | undefined {
  if (!branch || !leaf) return undefined;
  const stageIndex = ((branch - 1) * 10) + leaf;
  const baseTier = stageIndex <= 30 ? 0 : stageIndex <= 70 ? 1 : 2;
  const tiers: Difficulty[] = ['easy', 'normal', 'hard'];
  return Array.from({ length: SOLO_LEAF_QUESTIONS }, (_, round) => tiers[Math.min(2, baseTier + Math.floor(round / 2))]);
}

async function pickChallenges(supabase: any, count: number, difficulty?: string, difficultyPlan?: Difficulty[]) {
  const challenges: any[] = [];
  const used = new Set<string>();
  const usedPrompts = new Set<string>();
  const normalizePrompt = (value: unknown) => String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ar')
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  let previousSubtype: string | null = null;
  for (let i = 0; i < count; i++) {
    const requestedDifficulty = difficultyPlan?.[i] ?? difficulty;
    let query = supabase
      .from('challenges')
      .select('id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, max_length, asset_path, weight')
      .eq('active', true)
      .eq('qa_status', 'approved')
      .not('letter_pool', 'is', null)
      .not('max_length', 'is', null);
    if (requestedDifficulty && ['easy', 'normal', 'hard'].includes(requestedDifficulty)) {
      query = query.eq('difficulty', requestedDifficulty);
    }
    const { data } = await query.limit(240);
    const unused = (data ?? []).filter((c: any) => {
      const promptKey = normalizePrompt(c.prompt);
      const pool = Array.isArray(c.letter_pool) ? c.letter_pool : [];
      const maxLength = Number(c.max_length);
      return !used.has(c.id)
        && promptKey.length > 0
        && !usedPrompts.has(promptKey)
        && pool.length > 0
        && Number.isInteger(maxLength)
        && maxLength >= 1
        && maxLength <= pool.length;
    });
    const pool = unused.filter((c: any) => c.subtype !== previousSubtype);
    const candidates = pool.length ? pool : unused;
    if (!candidates.length) continue;
    // Weighted random while avoiding the same subtype in adjacent rounds.
    const totalW = candidates.reduce((s: number, c: any) => s + (Number(c.weight) || 10), 0);
    let r = Math.random() * totalW;
    let pick = candidates[0];
    for (const c of candidates) {
      r -= Number(c.weight) || 10;
      if (r <= 0) { pick = c; break; }
    }
    used.add(pick.id);
    usedPrompts.add(normalizePrompt(pick.prompt));
    previousSubtype = pick.subtype;
    challenges.push({
      ...pick,
      timeLimitMs: pick.time_limit_ms ?? 20000,
    });
  }
  return challenges;
}

async function createSoloMatch(
  supabase: any,
  user: any,
  _difficulty: string,
  journeyBranch?: number,
  journeyLeaf?: number,
  format = 'mixed',
) {
  if (
    typeof journeyBranch !== 'number' || !Number.isInteger(journeyBranch) || journeyBranch < 1 || journeyBranch > 10 ||
    typeof journeyLeaf !== 'number' || !Number.isInteger(journeyLeaf) || journeyLeaf < 1 || journeyLeaf > 10
  ) {
    return json({ error: 'مرحلة الغابة غير صالحة', code: 'INVALID_JOURNEY_STAGE' }, 400);
  }
  const { data, error } = await supabase.rpc('create_solo_match_atomic', {
    p_user_id: user.id,
    p_journey_branch: journeyBranch ?? null,
    p_journey_leaf: journeyLeaf ?? null,
    p_format: format,
  });
  if (error || !data?.matchId) {
    const message = error?.message ?? data?.error ?? 'SOLO_MATCH_CREATE_FAILED';
    if (message.includes('JOURNEY_STAGE_LOCKED')) return json({ error: 'أكمل الورقة السابقة أولاً', code: 'JOURNEY_STAGE_LOCKED' }, 409);
    if (message.includes('INVALID_JOURNEY_STAGE')) return json({ error: 'مرحلة الشجرة غير صالحة', code: 'INVALID_JOURNEY_STAGE' }, 400);
    if (message.includes('NOT_ENOUGH_PLAYABLE_CHALLENGES') || message.includes('SOLO_SHEET_NOT_PLAYABLE')) {
      return json({ error: 'ورقة هذه المرحلة لا تحتوي على خمسة أسئلة معتمدة بإجابات قابلة للتحقق.', code: 'SOLO_SHEET_NOT_PLAYABLE' }, 503);
    }
    if (message.includes('GAME_FORMAT_NOT_AVAILABLE')) return json({ error: 'هذا النمط يحتاج إلى محتوى معتمد إضافي حالياً', code: 'GAME_FORMAT_NOT_AVAILABLE' }, 503);
    if (message.includes('INVALID_GAME_FORMAT')) return json({ error: 'نمط اللعب غير صالح', code: 'INVALID_GAME_FORMAT' }, 400);
    console.error('[match] atomic Solo creation failed', error ?? data);
    return json({ error: 'تعذر إنشاء مباراة فردية كاملة بأمان', code: 'SOLO_MATCH_CREATE_FAILED' }, 503);
  }
  const match = await buildMatchState(supabase, data.matchId, user.id);
  if (!match) return json({ error: 'تم إنشاء المباراة لكن تعذر قراءة حالتها', code: 'MATCH_STATE_UNAVAILABLE' }, 503);
  return json({ match });
}

async function getSoloProgress(supabase: any, userId: string) {
  const { data, error } = await supabase
    .from('solo_journey_progress')
    .select('branch_number, leaf_number, completed_at')
    .eq('user_id', userId)
    .order('branch_number', { ascending: true })
    .order('leaf_number', { ascending: true });
  if (error) return json({ error: 'تعذر قراءة تقدم الشجرة', code: 'JOURNEY_PROGRESS_UNAVAILABLE' }, 503);
  return json({ progress: data ?? [] });
}

async function create1v1Match(
  supabase: any,
  user: any,
  opponentId: string,
  difficulty = 'normal',
  rematchOf?: string,
) {
  if (!opponentId) return json({ error: 'opponentId required' }, 400);
  const now = new Date().toISOString();
  const challenges = await pickChallenges(supabase, TOTAL_ROUNDS, difficulty);
  if (challenges.length < TOTAL_ROUNDS) {
    return json({ error: 'Not enough challenges in bank' }, 500);
  }

  const { data: match, error } = await supabase
    .from('matches')
    .insert({
      mode: '1v1',
      status: 'VS',
      current_round: 1,
      total_rounds: TOTAL_ROUNDS,
      sequence: 1,
      server_now: now,
      ...(rematchOf ? { rematch_of: rematchOf } : {}),
    })
    .select()
    .single();
  if (error) return json({ error: 'تعذر إتمام العملية حالياً.', code: 'DATABASE_ERROR' }, 500);

  const { data: p1 } = await supabase.from('profiles').select('username, avatar_url').eq('id', user.id).single();
  const { data: p2 } = await supabase.from('profiles').select('username, avatar_url').eq('id', opponentId).single();

  await supabase.from('match_participants').insert([
    { match_id: match.id, user_id: user.id, side: 'player', score: 0, username: p1?.username ?? 'p1', avatar_url: p1?.avatar_url },
    { match_id: match.id, user_id: opponentId, side: 'opponent', score: 0, username: p2?.username ?? 'p2', avatar_url: p2?.avatar_url },
  ]);

  await supabase.from('rounds').insert(
    challenges.map((ch: any, i: number) => ({
      match_id: match.id,
      round_number: i + 1,
      challenge_id: ch.id,
      status: 'pending',
      sequence: 0,
    }))
  );

  return json({ match: await buildMatchState(supabase, match.id) });
}

async function isBlockedPair(supabase: any, userId: string, otherUserId: string): Promise<boolean> {
  const { data, error } = await supabase.from('user_blocks')
    .select('blocker_id')
    .or(`and(blocker_id.eq.${userId},blocked_id.eq.${otherUserId}),and(blocker_id.eq.${otherUserId},blocked_id.eq.${userId})`)
    .limit(1);
  if (error) throw new Error('Unable to validate user safety relationship');
  return (data ?? []).length > 0;
}

async function createRematch(supabase: any, user: any, previousMatchId: string, difficulty = 'normal') {
  if (!previousMatchId) return json({ error: 'matchId required' }, 400);
  const { data: previous } = await supabase.from('matches').select('id, mode, status').eq('id', previousMatchId).single();
  if (!previous || previous.mode !== '1v1' || !['MATCH_FINISHED', 'FINAL_RESULT'].includes(previous.status)) {
    return json({ error: 'Rematch is only available after a finished 1v1' }, 400);
  }
  const { data: participants } = await supabase.from('match_participants').select('user_id, is_ai').eq('match_id', previousMatchId);
  if (!(participants ?? []).some((p: any) => p.user_id === user.id)) return json({ error: 'You were not a participant in this match' }, 403);
  const opponent = (participants ?? []).find((p: any) => p.user_id && p.user_id !== user.id && !p.is_ai);
  if (!opponent) return json({ error: 'Opponent is no longer available' }, 409);
  if (await isBlockedPair(supabase, user.id, opponent.user_id)) return json({ error: 'لا يمكن بدء إعادة مباراة مع مستخدم محظور.' }, 403);
  return create1v1Match(supabase, user, opponent.user_id, difficulty, previousMatchId);
}

async function getMatch(supabase: any, matchId: string, userId: string) {
  if (!matchId) return json({ error: 'matchId required' }, 400);
  const authz = await assertMatchParticipant(supabase, matchId, userId);
  if (!authz.ok) return json({ error: authz.error }, authz.status);
  const full = await buildMatchState(supabase, matchId, userId);
  if (!full) return json({ error: 'Match not found' }, 404);
  return json({ match: full });
}


/** Co-op: both partners vs shared rounds; team score = sum of human scores. */

function randomToken() {
  // Invitation tokens are bearer credentials; use the platform CSPRNG.
  return crypto.randomUUID().replaceAll('-', '');
}

async function createMatchInvite(supabase: any, user: any, difficulty: string, toUser?: string) {
  const token = randomToken();
  const { data, error } = await supabase.from('match_invites').insert({
    from_user: user.id,
    to_user: typeof toUser === 'string' && toUser !== user.id ? toUser : null,
    token,
    difficulty,
    status: 'pending',
  }).select().single();
  if (error) return json({ error: 'تعذر إتمام العملية حالياً.', code: 'DATABASE_ERROR' }, 500);
  return json({ invite: data, token, sharePath: `/play/invite/${token}` });
}

async function listDirectPlayers(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc('list_direct_players', { p_user_id: userId });
  if (error) return json({ error: 'تعذر تحميل اللاعبين المتصلين حالياً' }, 503);
  return json({ players: data ?? [] });
}

async function respondToInvite(supabase: any, userId: string, token: string, response: unknown) {
  if (!token || !['accepted', 'rejected'].includes(String(response))) return json({ error: 'استجابة الدعوة غير صالحة' }, 400);
  const { data: invite, error } = await supabase.from('match_invites')
    .select('id,from_user,to_user,status,expires_at').eq('token', token).maybeSingle();
  if (error || !invite) return json({ error: 'الدعوة غير موجودة' }, 404);
  if (invite.to_user !== userId) return json({ error: 'هذه الدعوة ليست موجهة إليك' }, 403);
  if (invite.status !== 'pending' || new Date(invite.expires_at).getTime() <= Date.now()) return json({ error: 'الدعوة غير متاحة' }, 409);
  if (String(response) === 'rejected') {
    const { error: updateError } = await supabase.from('match_invites').update({ status: 'rejected' }).eq('id', invite.id).eq('status', 'pending');
    if (updateError) return json({ error: 'تعذر رفض الدعوة' }, 503);
    return json({ ok: true, status: 'rejected' });
  }
  return await acceptMatchInvite(supabase, { id: userId }, token);
}

async function acceptMatchInvite(supabase: any, user: any, token: string) {
  if (!token) return json({ error: 'token required' }, 400);
  const { data: invite } = await supabase.from('match_invites').select('to_user').eq('token', token).maybeSingle();
  if (!invite) return json({ error: 'دعوة غير موجودة' }, 404);
  if (invite.to_user && invite.to_user !== user.id) return json({ error: 'هذه الدعوة ليست موجهة إليك' }, 403);
  const { data, error } = await supabase.rpc('accept_match_invite_atomic', {
    p_user_id: user.id,
    p_token: token,
  });
  if (error) {
    const message = error.message ?? '';
    if (message.includes('INVITE_NOT_FOUND')) return json({ error: 'دعوة غير موجودة' }, 404);
    if (message.includes('INVITE_UNAVAILABLE')) return json({ error: 'الدعوة غير متاحة' }, 409);
    if (message.includes('INVITE_SELF_ACCEPT')) return json({ error: 'لا تقبل دعوتك' }, 400);
    if (message.includes('INVITE_BLOCKED')) return json({ error: 'لا يمكن قبول دعوة بين مستخدمين محظورين.' }, 403);
    if (message.includes('NOT_ENOUGH_PLAYABLE_CHALLENGES')) return json({ error: 'لا تتوفر حالياً 15 سؤالاً معتمداً وقابلاً للعب للمواجهة المباشرة.' }, 503);
    console.error('[match] atomic invite acceptance failed', error);
    return json({ error: 'تعذر قبول الدعوة وإنشاء المباراة بأمان' }, 503);
  }
  if (data?.error === 'INVITE_EXPIRED') return json({ error: 'انتهت صلاحية الدعوة' }, 410);
  if (!data?.ok || !data?.matchId) return json({ error: 'تعذر قبول الدعوة' }, 503);
  const match = await buildMatchState(supabase, data.matchId, user.id);
  if (!match) return json({ error: 'تم إنشاء المباراة لكن تعذر قراءة حالتها', code: 'MATCH_STATE_UNAVAILABLE' }, 503);
  return json({ match });
}

async function createCoupleMatch(supabase: any, user: any, difficulty: string) {
  const normalizedDifficulty = ['easy', 'normal', 'hard'].includes(difficulty) ? difficulty : 'normal';
  const { data, error } = await supabase.rpc('create_couple_match_atomic', {
    p_user_id: user.id,
    p_difficulty: normalizedDifficulty,
  });
  if (error || !data?.matchId) {
    const message = error?.message ?? data?.error ?? 'COUPLE_MATCH_CREATE_FAILED';
    if (message.includes('ACTIVE_COUPLE_NOT_FOUND')) return json({ error: 'لا توجد ثنائية نشطة — اربط شريكك أولاً' }, 400);
    if (message.includes('COUPLE_BLOCKED')) return json({ error: 'لا يمكن بدء مباراة مع شريك محظور.' }, 403);
    if (message.includes('NOT_ENOUGH_PLAYABLE_CHALLENGES')) return json({ error: 'لا توجد خمس جولات معتمدة وقابلة للعب حالياً' }, 503);
    console.error('[match] atomic Couple creation failed', error ?? data);
    return json({ error: 'تعذر إنشاء مباراة الثنائية كاملة بأمان', code: 'COUPLE_MATCH_CREATE_FAILED' }, 503);
  }
  const match = await buildMatchState(supabase, data.matchId, user.id);
  if (!match) return json({ error: 'تم إنشاء المباراة لكن تعذر قراءة حالتها', code: 'MATCH_STATE_UNAVAILABLE' }, 503);
  return json({ match, coupleId: data.coupleId });
}

async function startRound(supabase: any, matchId: string, userId: string) {
  const authz = await assertMatchParticipant(supabase, matchId, userId);
  if (!authz.ok) return json({ error: authz.error }, authz.status);

  const notFin = await assertMatchNotFinished(supabase, matchId);
  if (!notFin.ok) {
    const { data: terminalMatch } = await supabase.from('matches').select('status').eq('id', matchId).maybeSingle();
    if (terminalMatch?.status === 'MATCH_FINISHED') return await finishMatch(supabase, matchId, userId);
    return json({ error: notFin.error }, notFin.status);
  }
  const match = notFin.match;

  // Atomic: only transitions pending → active once
  const { data: atomic, error: atomicErr } = await supabase.rpc('atomic_start_round', {
    p_match_id: matchId,
    p_round_number: match.current_round,
  });

  if (atomicErr) {
    console.error('[start_round] atomic', atomicErr);
    return json({ error: 'تعذر تثبيت العملية الذرية.', code: 'ATOMIC_OPERATION_FAILED' }, 500);
  }

  const row = Array.isArray(atomic) ? atomic[0] : atomic;
  if (!row?.ok) return json({ error: 'Round not found or invalid state' }, 404);

  return json({
    match: await buildMatchState(supabase, matchId, userId),
    alreadyStarted: !!row.already_started,
  });
}

/** Compute deterministic AI points; the advance RPC applies them idempotently. */
async function calculateAiRoundScore(supabase: any, matchId: string, roundNumber: number): Promise<number> {
  const { data: match } = await supabase.from('matches').select('*').eq('id', matchId).single();
  if (!match || !['solo', 'couple', '1v1'].includes(match.mode)) return 0;

  const { data: ai } = await supabase
    .from('match_participants')
    .select('*')
    .eq('match_id', matchId)
    .eq('is_ai', true)
    .maybeSingle();
  if (!ai) return 0;

  const { data: round } = await supabase
    .from('rounds')
    .select('*, challenge:challenges(type, difficulty, time_limit_ms)')
    .eq('match_id', matchId)
    .eq('round_number', roundNumber)
    .maybeSingle();
  if (!round) return 0;

  const difficulty = ai.ai_difficulty ?? match.difficulty ?? 'normal';
  const accuracy = AI_ACCURACY[difficulty] ?? 0.68;
  const roll = hash01(`${matchId}:${roundNumber}:ai`);
  const correct = roll < accuracy;
  const responseRatio = 0.35 + hash01(`${matchId}:${roundNumber}:t`) * 0.5;
  const timeLimit = match.mode === '1v1' ? 15000 : (round.challenge?.time_limit_ms ?? 15000);
  const responseTimeMs = Math.round(timeLimit * responseRatio);

  const score = calculateScore({
    outcome: correct ? 'correct' : 'wrong',
    responseTimeMs,
    timeLimitMs: timeLimit,
    difficulty: round.challenge?.difficulty ?? difficulty,
    challengeType: round.challenge?.type ?? 'knowledge',
    config: DEFAULT_SCORING,
  });

  return score.total;
}

async function nextRound(supabase: any, matchId: string, userId: string) {
  const authz = await assertMatchParticipant(supabase, matchId, userId);
  if (!authz.ok) return json({ error: authz.error }, authz.status);

  const notFin = await assertMatchNotFinished(supabase, matchId);
  if (!notFin.ok) return json({ error: notFin.error }, notFin.status);
  const match = notFin.match;

  // A second tap, realtime echo, or React effect must not close the next
  // pending round before the first caller starts it. Return the authoritative
  // state and let the caller invoke start_round idempotently.
  if (match.status === 'ROUND_STARTING') {
    return json({ match: await buildMatchState(supabase, matchId, userId), advanced: true, alreadyAdvanced: true });
  }

  // After the third five-question group, the database decides whether the single
  // five-question tiebreak group is required. The RPC is safe under concurrent retries.
  if (match.mode === '1v1' && match.current_round === 15) {
    const { data: tieData, error: tieError } = await supabase.rpc('prepare_1v1_tiebreak_atomic', {
      p_match_id: matchId,
      p_expected_round: match.current_round,
    });
    if (tieError) {
      console.error('[next_round] tiebreak preparation failed', tieError.message);
      return json({ error: 'تعذر حسم نتيجة المجموعات بأمان', code: 'TIEBREAK_PREPARATION_UNAVAILABLE', retryable: true }, 503);
    }
    const tie = Array.isArray(tieData) ? tieData[0] : tieData;
    if (tie?.created === true) {
      return json({ match: await buildMatchState(supabase, matchId, userId), advanced: true, tiebreak: true });
    }
    if (tie?.code === 'TIEBREAK_CONTENT_UNAVAILABLE') {
      return json({ error: 'لا تتوفر حالياً مادة معتمدة لكسر التعادل؛ لم يتم إعلان فائز', code: 'TIEBREAK_CONTENT_UNAVAILABLE' }, 503);
    }
    if (tie?.code === 'ROUND_NOT_READY') {
      return json({ error: 'بانتظار إجابة اللاعب الآخر أو انتهاء الوقت', code: 'ROUND_NOT_READY', match: await buildMatchState(supabase, matchId, userId) }, 409);
    }
  }

  if (match.mode === 'team' && match.current_round === 25 && match.total_rounds === 25) {
    const { data: teamTieData, error: teamTieError } = await supabase.rpc('prepare_team_tiebreak_atomic', {
      p_match_id: matchId,
      p_expected_round: match.current_round,
    });
    if (teamTieError) {
      console.error('[next_round] team tiebreak preparation failed', teamTieError.message);
      return json({ error: 'تعذر حسم تعادل دوري الأبطال بأمان', code: 'TEAM_TIEBREAK_PREPARATION_UNAVAILABLE', retryable: true }, 503);
    }
    const teamTie = Array.isArray(teamTieData) ? teamTieData[0] : teamTieData;
    if (teamTie?.created === true) {
      return json({ match: await buildMatchState(supabase, matchId, userId), advanced: true, tiebreak: true });
    }
    if (teamTie?.code === 'ROUND_NOT_READY') {
      return json({ error: 'بانتظار إجابات أعضاء الفريق أو انتهاء الوقت', code: 'ROUND_NOT_READY', match: await buildMatchState(supabase, matchId, userId) }, 409);
    }
    if (teamTie?.code === 'TIEBREAK_CONTENT_UNAVAILABLE') {
      return json({ error: 'لا تتوفر حالياً مادة معتمدة للجولة الفاصلة؛ لم يتم إعلان فائز', code: 'TIEBREAK_CONTENT_UNAVAILABLE' }, 503);
    }
    if (teamTie?.code === 'NO_TIE' || teamTie?.code === 'MATCH_FINISHED') {
      return await finishMatch(supabase, matchId, userId);
    }
    if (teamTie?.code !== 'NOT_APPLICABLE') {
      return json({ error: 'تعذر تثبيت نتيجة دوري الأبطال', code: teamTie?.code ?? 'TEAM_TIEBREAK_REJECTED' }, 409);
    }
  }

  const aiScoreDelta = await calculateAiRoundScore(supabase, matchId, match.current_round);
  let { data: result, error: advanceErr } = await supabase.rpc('advance_match_round', {
    p_match_id: matchId,
    p_expected_round: match.current_round,
    p_ai_score_delta: aiScoreDelta,
  });
  if (advanceErr) {
    console.error('[next_round] atomic advance failed; retrying once', {
      message: advanceErr.message,
      code: (advanceErr as any).code,
      details: (advanceErr as any).details,
      hint: (advanceErr as any).hint,
    });
    await new Promise((resolve) => setTimeout(resolve, 180));
    const retry = await supabase.rpc('advance_match_round', {
      p_match_id: matchId,
      p_expected_round: match.current_round,
      p_ai_score_delta: aiScoreDelta,
    });
    if (retry.error) {
      console.error('[next_round] atomic advance retry failed', {
        message: retry.error.message,
        code: (retry.error as any).code,
        details: (retry.error as any).details,
        hint: (retry.error as any).hint,
      });
      return json({ error: 'تعذر تثبيت انتقال الجولة ذرياً، أعد المحاولة', code: 'ROUND_ADVANCE_UNAVAILABLE', retryable: true }, 503);
    }
    result = retry.data;
  }

  const row = Array.isArray(result) ? result[0] : result;
  if (!row) return json({ error: 'تعذر قراءة نتيجة انتقال الجولة', code: 'ROUND_ADVANCE_EMPTY' }, 503);

  if (!row.ok && row.code === 'ROUND_NOT_READY') {
    return json({
      error: 'لا يمكن الانتقال بعد — بانتظار الخصم أو انتهاء الوقت',
      code: 'ROUND_NOT_READY',
      match: await buildMatchState(supabase, matchId, userId),
    }, 409);
  }

  if (!row.ok && row.code === 'MATCH_FINISHED') {
    return await finishMatch(supabase, matchId, userId);
  }

  if (!row.ok && ['STALE_ROUND', 'ROUND_ALREADY_FINISHED'].includes(String(row.code))) {
    return json({
      match: await buildMatchState(supabase, matchId, userId),
      advanced: false,
      alreadyAdvanced: true,
    });
  }

  if (!row.ok) return json({ error: 'لا يمكن الانتقال بهذه الحالة', code: row.code ?? 'ROUND_ADVANCE_REJECTED' }, 409);

  if (row.code === 'MATCH_FINISHED') return await finishMatch(supabase, matchId, userId);
  return json({ match: await buildMatchState(supabase, matchId, userId), advanced: true });
}

async function abandonMatch(supabase: any, matchId: string, userId: string, reason: string) {
  const { data, error } = await supabase.rpc('abandon_match_atomic', {
    p_match_id: matchId,
    p_user_id: userId,
    p_reason: reason,
  });
  if (error) {
    const message = error.message ?? '';
    if (message.includes('MATCH_NOT_FOUND')) return json({ error: 'المباراة غير موجودة' }, 404);
    if (message.includes('MATCH_PARTICIPANT_REQUIRED')) return json({ error: 'لست مشاركًا في هذه المباراة' }, 403);
    console.error('[match] atomic abandon failed', error);
    return json({ error: 'تعذر تسجيل مغادرة المباراة' }, 503);
  }
  return json(data ?? { ok: false });
}

async function finishMatch(supabase: any, matchId: string, userId: string | null) {
  if (userId) {
    const authz = await assertMatchParticipant(supabase, matchId, userId);
    if (!authz.ok) return json({ error: authz.error }, authz.status);
  }

  // Settlement is only legal after the authoritative round transition has
  // closed the final round. A client must not finish an in-progress match.
  const { data: currentMatch, error: currentMatchError } = await supabase
    .from('matches')
    .select('status, mode')
    .eq('id', matchId)
    .maybeSingle();
  if (currentMatchError || !currentMatch) {
    return json({ error: 'المباراة غير موجودة', code: 'MATCH_NOT_FOUND' }, 404);
  }
  if (!['MATCH_FINISHED', 'FINAL_RESULT'].includes(String(currentMatch.status))) {
    return json({ error: 'لا يمكن إنهاء المباراة قبل إكمال جولاتها', code: 'MATCH_NOT_READY' }, 409);
  }

  const { data: settled, error: settleErr } = await supabase.rpc('settle_match', { p_match_id: matchId });
  if (settleErr || !settled?.ok) {
    console.error('[finish] atomic settlement failed', settleErr?.message ?? settled);
    return json({ error: 'تعذر تثبيت نتيجة المباراة ذرياً، أعد المحاولة', code: 'SETTLEMENT_UNAVAILABLE' }, 503);
  }
  let journeyProgress = null;
  if (userId) {
    const { data: journeyMatch } = await supabase
      .from('matches')
      .select('mode, config_snapshot')
      .eq('id', matchId)
      .maybeSingle();
    const branch = Number(journeyMatch?.config_snapshot?.journeyBranch);
    const leaf = Number(journeyMatch?.config_snapshot?.journeyLeaf);
    if (journeyMatch?.mode === 'solo' && Number.isInteger(branch) && Number.isInteger(leaf)) {
      const { data: progress, error: progressError } = await completeSoloJourneyLeafWithRetry(supabase, {
        p_user_id: userId,
        p_branch_number: branch,
        p_leaf_number: leaf,
        p_match_id: matchId,
      });
      if (progressError) {
        console.error('[finish] challenge tree progress failed after retry', progressError);
        return json({ error: 'تم تثبيت نتيجة المباراة، لكن تعذر حفظ تقدم المرحلة. أعد المحاولة.', code: 'JOURNEY_PROGRESS_UNAVAILABLE' }, 503);
      }
      journeyProgress = Array.isArray(progress) ? progress[0] ?? null : progress;
    }
  }
  const state = await buildMatchState(supabase, matchId, userId ?? undefined);
  const rewards = await loadSettlementRewards(supabase, matchId, String(currentMatch.mode), settled, state);
  return json({ match: state, rewards, journeyProgress, alreadySettled: !!settled.already });

}

async function completeSoloJourneyLeafWithRetry(supabase: any, args: Record<string, unknown>) {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await supabase.rpc('complete_solo_journey_leaf', args);
    if (!result.error) return result;
    lastError = result.error;
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 180));
  }
  return { data: null, error: lastError };
}

async function loadRewardSnapshot(supabase: any, matchId: string) {
  const { data: parts } = await supabase
    .from('match_participants')
    .select('user_id, is_ai')
    .eq('match_id', matchId);
  const out = [];
  for (const p of parts ?? []) {
    if (!p.user_id || p.is_ai) continue;
    const { data: prof, error: profileError } = await supabase
      .from('profiles')
      .select('wins, losses, total_matches, xp, level, xp_to_next, coins, username, display_name')
      .eq('id', p.user_id)
      .single();
    if (profileError || !prof) {
      console.error('[finish] reward snapshot unavailable', p.user_id, profileError?.message ?? 'profile missing');
      continue;
    }
    out.push({ userId: p.user_id, profile: prof, coinsBalance: prof.coins ?? 0 });
  }
  return out;
}

async function loadSettlementRewards(supabase: any, matchId: string, mode: string, settled: any, state: any) {
  const [snapshots, xpRows, coinRows] = await Promise.all([
    loadRewardSnapshot(supabase, matchId),
    supabase.from('xp_events')
      .select('user_id, amount, source')
      .eq('match_id', matchId)
      .in('source', ['direct_match_answer', 'match_finish']),
    supabase.from('wallet_ledger')
      .select('user_id, amount')
      .eq('reference_id', matchId)
      .eq('type', 'match_reward'),
  ]);
  const coinsByUser = new Map<string, number>();
  for (const row of coinRows.data ?? []) {
    coinsByUser.set(row.user_id, (coinsByUser.get(row.user_id) ?? 0) + Number(row.amount ?? 0));
  }
  const baseByUser = new Map<string, any>();
  for (const row of Array.isArray(settled?.rewards) ? settled.rewards : []) {
    baseByUser.set(row.userId, row);
  }
  return snapshots.map((snapshot: any) => {
    const base = baseByUser.get(snapshot.userId) ?? {};
    const eventXp = (xpRows.data ?? [])
      .filter((row: any) => row.user_id === snapshot.userId
        && (mode === '1v1' ? row.source === 'direct_match_answer' : row.source === 'match_finish'))
      .reduce((sum: number, row: any) => sum + Number(row.amount ?? 0), 0);
    const xpGain = eventXp || Number(base.xp ?? 0);
    const coinGain = coinsByUser.get(snapshot.userId) ?? Number(base.coins ?? 0);
    return {
      ...base,
      ...snapshot,
      won: typeof base.won === 'boolean' ? base.won : state?.winnerId === snapshot.userId,
      draw: typeof base.draw === 'boolean' ? base.draw : state?.winnerId === null || state?.winnerId === undefined,
      xpGain,
      coinGain,
    };
  });
}

async function buildMatchState(supabase: any, matchId: string, viewerId?: string) {
  const { data: match } = await supabase.from('matches').select('*').eq('id', matchId).single();
  if (!match) return null;

  const { data: participants } = await supabase
    .from('match_participants')
    .select('*')
    .eq('match_id', matchId);

  const { data: round } = await supabase
    .from('rounds')
    .select('*, challenge:challenges(id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, max_length, image_url, asset_path)')
    .eq('match_id', matchId)
    .eq('round_number', match.current_round)
    .maybeSingle();

  const { data: tournamentFixture } = match.mode === 'team'
    ? await supabase.from('tournament_matches').select('id').eq('match_id', matchId).maybeSingle()
    : { data: null };

  let teamRoundResult: any = null;
  if (match.mode === 'team') {
    const { data: latestTeamRound } = await supabase.from('rounds')
      .select('id, round_number')
      .eq('match_id', matchId)
      .eq('status', 'finished')
      .order('round_number', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestTeamRound?.id) {
      const { data: sides } = await supabase.from('team_round_results')
        .select('side, winning_answer, winning_vote_count, is_tied, is_correct, vote_breakdown')
        .eq('round_id', latestTeamRound.id)
        .order('side');
      teamRoundResult = { roundNumber: latestTeamRound.round_number, sides: sides ?? [] };
    }
  }

  let myLastAnswer = null;
  if (viewerId && round?.id) {
    const { data: sub } = await supabase
      .from('answer_submissions')
      .select('id, outcome, points, bonus, response_time_ms, server_validated_at')
      .eq('round_id', round.id)
      .eq('user_id', viewerId)
      .order('server_validated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (sub) {
      myLastAnswer = {
        isCorrect: sub.outcome === 'correct',
        score: (sub.points ?? 0) + (sub.bonus ?? 0),
        responseTimeMs: sub.response_time_ms,
        submittedAt: sub.server_validated_at,
        outcome: sub.outcome,
      };
    }
  }

  // Correctness is never part of the live question payload. Once this viewer
  // has a persisted result, reveal only the answer for the current round so
  // wrong/timeout states can explain the result without enabling prediction.
  const revealAnswer = Boolean(myLastAnswer && round?.challenge?.id);
  const { data: roundChoices } = round?.challenge?.id
    ? await supabase
      .from('challenge_choices')
      .select(revealAnswer ? 'choice_id, label, is_correct' : 'choice_id, label')
      .eq('challenge_id', round.challenge.id)
      .order('choice_id')
    : { data: [] };
  const correctChoice = revealAnswer
    ? (roundChoices ?? []).find((choice: any) => choice.is_correct)
    : null;
  const { data: acceptedAnswers } = revealAnswer
    ? await supabase.from('challenge_answers').select('normalized_answer').eq('challenge_id', round.challenge.id).limit(1)
    : { data: [] };
  let soloCorrectCount: number | undefined;
  let soloRequiredCorrect: number | undefined;
  let soloLeafQuestions: number | undefined;
  if (match.mode === 'solo' && viewerId) {
    const { count } = await supabase
      .from('answer_submissions')
      .select('id', { count: 'exact', head: true })
      .eq('match_id', matchId)
      .eq('user_id', viewerId)
      .eq('outcome', 'correct');
    soloCorrectCount = Number(count ?? 0);
    soloRequiredCorrect = Number(match.config_snapshot?.requiredCorrect ?? SOLO_REQUIRED_CORRECT);
    soloLeafQuestions = Number(match.config_snapshot?.leafQuestions ?? match.total_rounds ?? SOLO_LEAF_QUESTIONS);
  }
  const player = participants?.find((p: any) => p.side === 'player' || (!p.is_ai && p.user_id === viewerId));
  const opponent = participants?.find((p: any) => p.is_ai || p.side === 'opponent' || p.side === 'ai');
  // For 1v1 without sides, pick other human
  let playerOut = player;
  let opponentOut = opponent;
  const winningParticipant = participants?.find((p: any) => p.user_id === match.winner_id);
  const viewerParticipant = viewerId ? participants?.find((p: any) => p.user_id === viewerId) : null;
  const viewerWinnerId = match.mode === 'team' && viewerId && winningParticipant && viewerParticipant?.side === winningParticipant.side
    ? viewerId
    : match.winner_id;
  if (viewerId && participants) {
    const me = participants.find((p: any) => p.user_id === viewerId);
    const other = participants.find((p: any) => p.user_id !== viewerId);
    if (me) playerOut = me;
    if (other) opponentOut = other;
  }

  let groupResults: Array<{ groupNumber: number; playerPoints: number; opponentPoints: number; playerCorrect: number; opponentCorrect: number; completedQuestions: number; winner: 'player' | 'opponent' | 'draw' | 'pending' }> | undefined;
  if (match.mode === '1v1' && playerOut?.user_id && opponentOut?.user_id) {
    const { data: groupRounds } = await supabase.from('rounds')
      .select('id,round_number,status')
      .eq('match_id', matchId)
      .gte('round_number', 1)
      .lte('round_number', 20)
      .order('round_number');
    const roundIds = (groupRounds ?? []).map((r: any) => r.id);
    const { data: groupAnswers } = roundIds.length
      ? await supabase.from('answer_submissions')
        .select('round_id,user_id,outcome,points,bonus')
        .in('round_id', roundIds)
      : { data: [] };
    groupResults = Array.from({ length: match.total_rounds > 15 ? 4 : 3 }, (_, index) => {
      const first = index * 5 + 1;
      const rows = (groupRounds ?? []).filter((r: any) => r.round_number >= first && r.round_number < first + 5);
      const answers = (groupAnswers ?? []).filter((a: any) => rows.some((r: any) => r.id === a.round_id));
      const mine = answers.filter((a: any) => a.user_id === playerOut.user_id);
      const theirs = answers.filter((a: any) => a.user_id === opponentOut.user_id);
      const playerPoints = mine.reduce((sum: number, a: any) => sum + Number(a.points ?? 0) + Number(a.bonus ?? 0), 0);
      const opponentPoints = theirs.reduce((sum: number, a: any) => sum + Number(a.points ?? 0) + Number(a.bonus ?? 0), 0);
      const completedQuestions = rows.filter((r: any) => r.status === 'finished').length;
      const winner = completedQuestions < 5 ? 'pending' : playerPoints > opponentPoints ? 'player' : opponentPoints > playerPoints ? 'opponent' : 'draw';
      return {
        groupNumber: index + 1, playerPoints, opponentPoints,
        playerCorrect: mine.filter((a: any) => a.outcome === 'correct').length,
        opponentCorrect: theirs.filter((a: any) => a.outcome === 'correct').length,
        completedQuestions, winner,
      };
    });
  }

  return {
    matchId: match.id,
    tournamentMatchId: tournamentFixture?.id ?? null,
    mode: match.mode,
    status: match.status,
    sequence: match.sequence,
    currentRound: match.current_round,
    totalRounds: match.total_rounds,
    groupResults,
    teamRoundResult,
    soloCorrectCount,
    soloRequiredCorrect,
    soloLeafQuestions,
    player: playerOut
      ? {
          id: playerOut.user_id,
          username: playerOut.username,
          avatarUrl: playerOut.avatar_url,
          score: playerOut.score,
          side: playerOut.side,
        }
      : null,
    opponent: opponentOut
      ? {
          id: opponentOut.user_id ?? 'ai',
          username: opponentOut.username,
          avatarUrl: opponentOut.avatar_url,
          score: opponentOut.score,
          side: opponentOut.side,
          isAi: opponentOut.is_ai,
        }
      : null,
    round: round
      ? {
          roundId: round.id,
          matchId: match.id,
          roundNumber: round.round_number,
          challenge: {
            id: round.challenge?.id ?? round.challenge_id,
            type: round.challenge?.type,
            subtype: round.challenge?.subtype,
            prompt: round.challenge?.prompt,
            difficulty: round.challenge?.difficulty,
            timeLimitMs: match.mode === '1v1' || match.mode === 'team' ? 15000 : (round.challenge?.time_limit_ms ?? 15000),
            letterPool: round.challenge?.letter_pool,
            maxLength: round.challenge?.max_length,
            correctChoiceId: correctChoice?.choice_id ?? null,
            correctAnswer: acceptedAnswers?.[0]?.normalized_answer ?? null,
            imageUrl: round.challenge?.image_url ?? null,
            imageAssetPath: round.challenge?.asset_path ?? null,
            choices: roundChoices.map((choice: any) => ({ id: choice.choice_id, label: choice.label })),
            version: 1,
          },
          status: round.status,
          serverStartAt: round.server_start_at,
          serverEndAt: round.server_end_at,
          sequence: round.sequence,
        }
      : null,
    lastAnswerResult: myLastAnswer,
    myLastAnswer,
    lastRoundResult: null,
    winnerId: viewerWinnerId,
    coupleId: match.couple_id ?? null,
    teamScore:
      match.mode === 'couple' && participants
        ? participants.filter((p: any) => !p.is_ai).reduce((s: number, p: any) => s + (Number(p.score) || 0), 0)
        : null,
    teamSize: match.team_size ?? null,
    participants: (participants || []).map((p: any) => ({
      userId: p.user_id,
      username: p.username,
      score: p.score,
      side: p.side,
      isAi: p.is_ai,
    })),
    teamScoreA:
      match.mode === 'team' && participants
        ? participants.filter((p: any) => p.side === 'team_a' || p.side === 'player').reduce((s: number, p: any) => s + (Number(p.score) || 0), 0)
        : null,
    teamScoreB:
      match.mode === 'team' && participants
        ? participants.filter((p: any) => p.side === 'team_b' || p.side === 'opponent').reduce((s: number, p: any) => s + (Number(p.score) || 0), 0)
        : null,
    aiScore:
      participants
        ? participants.filter((p: any) => p.is_ai).reduce((s: number, p: any) => s + (Number(p.score) || 0), 0)
        : null,
    serverNow: new Date().toISOString(),
    createdAt: match.created_at,
    startedAt: match.started_at,
    endedAt: match.ended_at,
  };
}
