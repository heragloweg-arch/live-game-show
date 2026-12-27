/**
 * Edge Function: room
 * Live room challenges — host pushes questions, participants answer.
 *
 * Actions:
 *  start_challenge { roomId }
 *  get_state       { roomId }
 *  submit_answer   { roomId, roomRoundId, requestId, answer, clientTimestamp }
 *  reveal          { roomId, roomRoundId }
 *  close_round     { roomId, roomRoundId }
 *  leaderboard     { roomId }
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { normalizeArabic } from '../_shared/arabic.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';
import { calculateScore, DEFAULT_SCORING } from '../_shared/scoring.ts';
import {
  acceptedAnswersAfterReveal,
  answerContextMatches,
  isRoomMember,
} from '../_shared/roomChallengeSecurity.ts';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

class RoomAuthorizationError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'RoomAuthorizationError';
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

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `room:${action || 'unknown'}`, 30, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    if (action === 'start_challenge') {
      return await startChallenge(supabase, user.id, body.roomId);
    }
    if (action === 'get_state') {
      return await getState(supabase, user.id, body.roomId);
    }
    if (action === 'submit_answer') {
      return await submitAnswer(supabase, user.id, body);
    }
    if (action === 'reveal') {
      return await reveal(supabase, user.id, body.roomId, body.roomRoundId);
    }
    if (action === 'close_round') {
      return await closeRound(supabase, user.id, body.roomId, body.roomRoundId);
    }
    if (action === 'leaderboard') {
      return await leaderboard(supabase, user.id, body.roomId);
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    if (err instanceof RoomAuthorizationError) {
      const message = err.status === 404 ? 'الغرفة غير موجودة.' : err.status === 409 ? 'الغرفة منتهية.' : 'هذه العملية متاحة لمضيف الغرفة فقط.';
      return json({ error: message, code: err.code }, err.status);
    }
    console.error('[room]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

async function assertHost(supabase: any, roomId: string, userId: string) {
  const { data: room, error } = await supabase.from('rooms').select('*').eq('id', roomId).maybeSingle();
  if (error) throw new RoomAuthorizationError(503, 'ROOM_LOOKUP_UNAVAILABLE');
  if (!room) throw new RoomAuthorizationError(404, 'ROOM_NOT_FOUND');
  if (room.host_id !== userId) throw new RoomAuthorizationError(403, 'HOST_REQUIRED');
  if (room.status === 'ended') throw new RoomAuthorizationError(409, 'ROOM_ENDED');
  const access = await isRoomParticipant(supabase, roomId, userId);
  if (!access.allowed) throw new RoomAuthorizationError(403, 'ROOM_PARTICIPANT_REQUIRED');
  return room;
}

async function isRoomParticipant(supabase: any, roomId: string, userId: string) {
  const { data: room, error: roomError } = await supabase.from('rooms').select('host_id').eq('id', roomId).maybeSingle();
  if (roomError || !room) return { exists: false, allowed: false };
  const { data: participant, error: participantError } = await supabase.from('room_participants')
    .select('user_id').eq('room_id', roomId).eq('user_id', userId).maybeSingle();
  if (participantError) return { exists: true, allowed: false };
  if (!isRoomMember(userId, room.host_id, participant?.user_id)) return { exists: true, allowed: false };

  const { data: members, error: membersError } = await supabase.from('room_participants')
    .select('user_id').eq('room_id', roomId).neq('user_id', userId);
  if (membersError) return { exists: true, allowed: false };
  const otherIds = new Set((members ?? []).map((row: any) => String(row.user_id)));
  if (!otherIds.size) return { exists: true, allowed: true };
  const { data: blocks, error: blocksError } = await supabase.from('user_blocks')
    .select('blocker_id,blocked_id').or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`);
  if (blocksError) return { exists: true, allowed: false };
  const hasBlockedPeer = (blocks ?? []).some((row: any) => {
    const peer = String(row.blocker_id) === userId ? String(row.blocked_id) : String(row.blocker_id);
    return otherIds.has(peer);
  });
  return { exists: true, allowed: !hasBlockedPeer };
}

async function startChallenge(supabase: any, userId: string, roomId: string) {
  if (!roomId) return json({ error: 'roomId required' }, 400);
  const room = await assertHost(supabase, roomId, userId);
  // The atomic SQL selector enforces the same production contract as the
  // former client query: .not('letter_pool', 'is', null) and .not('max_length', 'is', null).
  if (room.status !== 'live' && room.status !== 'waiting') {
    return json({ error: 'يجب بدء البث قبل إطلاق التحدي.', code: 'ROOM_NOT_LIVE' }, 409);
  }
  const { data, error } = await supabase.rpc('start_room_challenge_atomic', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  if (error) return json({ error: 'تعذر تثبيت انتقال الجولة ذرياً، أعد المحاولة.', code: 'ATOMIC_OPERATION_FAILED' }, 503);
  if (!data?.ok) {
    const status = data?.code === 'ROOM_COMPLETE' ? 409 : data?.code === 'NO_PLAYABLE_CHALLENGE' ? 503 : 409;
    return json({ error: data?.code === 'ROOM_COMPLETE' ? 'انتهت الجولة — الفريق الأعلى نقاطًا هو الفائز.' : 'تعذر بدء الجولة.', code: data?.code }, status);
  }
  return json({ round: data.round });
}

async function getState(supabase: any, userId: string, roomId: string) {
  if (!roomId) return json({ error: 'roomId required' }, 400);

  const access = await isRoomParticipant(supabase, roomId, userId);
  if (!access.exists) return json({ error: 'Room not found' }, 404);
  if (!access.allowed) return json({ error: 'Not a room participant' }, 403);

  const { data: room } = await supabase.from('rooms').select('*').eq('id', roomId).single();
  if (!room) return json({ error: 'Room not found' }, 404);

  const { data: expired } = await supabase.from('room_rounds').select('id')
    .eq('room_id', roomId).eq('status', 'active').lt('server_end_at', new Date().toISOString()).limit(1);
  if (expired?.[0]?.id) {
    const { error: expiryError } = await supabase.rpc('expire_room_round_atomic', { p_room_id: roomId });
    if (expiryError) console.warn('[room] expire transition failed', expiryError.message);
  }

  const { data: round } = await supabase
    .from('room_rounds')
    .select('*, challenge:challenges(id, type, subtype, prompt, difficulty, time_limit_ms, letter_pool, max_length, image_url, asset_path)')
    .eq('room_id', roomId)
    .in('status', ['active', 'revealed'])
    .order('sequence', { ascending: false })
    .limit(1)
    .maybeSingle();

  let payload: any = null;
  if (round) {
    const { data: roundChoices } = await supabase.from('challenge_choices').select('choice_id, label').eq('challenge_id', round.challenge_id).order('choice_id');
    let acceptedAnswers: string[] = [];
    if (round.status === 'revealed') {
      const { data: answerRows } = await supabase
        .from('challenge_answers')
        .select('accepted_answer')
        .eq('challenge_id', round.challenge_id)
        .limit(10);
      acceptedAnswers = acceptedAnswersAfterReveal(round.status, answerRows ?? []);
    }

    payload = {
      id: round.id,
      roomId,
      roundNumber: round.round_number,
      status: round.status,
      serverStartAt: round.server_start_at,
      serverEndAt: round.server_end_at,
      sequence: round.sequence,
      challenge: {
        id: round.challenge?.id ?? round.challenge_id,
        type: round.challenge?.type,
        subtype: round.challenge?.subtype,
        prompt: round.challenge?.prompt,
        difficulty: round.challenge?.difficulty,
        timeLimitMs: round.challenge?.time_limit_ms ?? 20000,
        letterPool: round.challenge?.letter_pool,
        maxLength: round.challenge?.max_length,
        imageUrl: round.challenge?.image_url ?? null,
        imageAssetPath: round.challenge?.asset_path ?? null,
        choices: (roundChoices ?? []).map((choice: any) => ({ id: choice.choice_id, label: choice.label })),
        acceptedAnswers: acceptedAnswers.length ? acceptedAnswers : undefined,
      },
    };
  }

  return json({
    room: {
      id: room.id,
      code: room.code,
      title: room.title,
      status: room.status,
      hostId: room.host_id,
    },
    round: payload,
    serverNow: new Date().toISOString(),
  });
}

function answerContextFromRow(row: any) {
  return { roomId: row.room_id, roundId: row.room_round_id, userId: row.user_id };
}

function answerResult(requestId: string, answer: any, duplicate = false) {
  return json({
    result: {
      requestId,
      outcome: answer.outcome,
      points: answer.points,
      bonus: answer.bonus,
      total: (answer.points ?? 0) + (answer.bonus ?? 0),
      duplicate,
    },
  });
}

async function insertRoomAnswer(supabase: any, answer: any) {
  const { error } = await supabase.from('room_answers').insert(answer);
  if (!error) return { answer, duplicate: false };

  const { data: byRequestId } = await supabase
    .from('room_answers')
    .select('*')
    .eq('request_id', answer.request_id)
    .maybeSingle();
  if (byRequestId) {
    if (!answerContextMatches(answerContextFromRow(byRequestId), answerContextFromRow(answer))) {
      return { error: 'request_id_conflict' };
    }
    return { answer: byRequestId, duplicate: true };
  }

  const { data: byParticipant } = await supabase
    .from('room_answers')
    .select('*')
    .eq('room_round_id', answer.room_round_id)
    .eq('user_id', answer.user_id)
    .maybeSingle();
  if (byParticipant && answerContextMatches(answerContextFromRow(byParticipant), answerContextFromRow(answer))) {
    return { answer: byParticipant, duplicate: true };
  }

  return { error: error.message || 'answer_insert_failed' };
}

async function submitAnswer(supabase: any, userId: string, body: any) {
  const { roomId, roomRoundId, requestId, answer, clientTimestamp } = body;
  if (
    typeof roomId !== 'string' || !roomId ||
    typeof roomRoundId !== 'string' || !roomRoundId ||
    typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 128 ||
    typeof answer !== 'string' || !answer.trim() || answer.length > 500
  ) return json({ error: 'Missing fields' }, 400);

  const access = await isRoomParticipant(supabase, roomId, userId);
  if (!access.exists) return json({ error: 'Room not found' }, 404);
  if (!access.allowed) return json({ error: 'Not a participant' }, 403);

  const { data: round, error: roundError } = await supabase
    .from('room_rounds')
    .select('id, challenge_id, server_start_at, server_end_at, status, challenge:challenges(type, difficulty, time_limit_ms)')
    .eq('id', roomRoundId).eq('room_id', roomId).maybeSingle();
  if (roundError || !round) return json({ error: 'Round not found' }, 404);

  const normalized = normalizeArabic(answer);
  const now = new Date();
  const responseTimeMs = round.server_start_at
    ? Math.max(0, now.getTime() - new Date(round.server_start_at).getTime()) : 5000;
  let isCorrect = false;
  const { data: accepted } = await supabase.from('challenge_answers')
    .select('normalized_answer').eq('challenge_id', round.challenge_id).limit(50);
  if (accepted?.some((a: any) => a.normalized_answer === normalized)) isCorrect = true;
  if (!isCorrect) {
    const { data: choices } = await supabase.from('challenge_choices')
      .select('choice_id, label, is_correct').eq('challenge_id', round.challenge_id).limit(50);
    isCorrect = !!choices?.some((c: any) => c.is_correct && (c.choice_id === answer || normalizeArabic(c.label) === normalized));
  }
  const score = calculateScore({
    outcome: isCorrect ? 'correct' : 'wrong',
    responseTimeMs,
    timeLimitMs: round.challenge?.time_limit_ms ?? 15000,
    difficulty: round.challenge?.difficulty ?? 'normal',
    challengeType: round.challenge?.type ?? 'knowledge',
    config: DEFAULT_SCORING,
  });
  const { data, error } = await supabase.rpc('submit_room_answer_atomic', {
    p_request_id: requestId,
    p_room_id: roomId,
    p_round_id: roomRoundId,
    p_user_id: userId,
    p_answer: answer,
    p_normalized: normalized,
    p_points: score.points,
    p_bonus: score.bonus,
    p_response_time_ms: responseTimeMs,
  });
  if (error) return json({ error: 'تعذر تثبيت الإجابة ذرياً، أعد المحاولة.', code: 'ATOMIC_OPERATION_FAILED' }, 503);
  if (!data?.accepted) return json({ error: data?.code || 'answer_rejected', code: data?.code }, data?.code === 'REQUEST_ID_CONFLICT' ? 409 : 400);
  return answerResult(data.requestId ?? requestId, data, Boolean(data.duplicate));
}

async function reveal(supabase: any, userId: string, roomId: string, roomRoundId: string) {
  const { data, error } = await supabase.rpc('reveal_room_round_atomic', {
    p_room_id: roomId, p_round_id: roomRoundId, p_user_id: userId,
  });
  if (error) return json({ error: 'الخدمة غير متاحة مؤقتاً، حاول مرة أخرى.', code: 'SERVICE_UNAVAILABLE' }, 503);
  if (!data?.ok) return json({ error: 'الجولة غير نشطة أو غير موجودة.', code: data?.code }, data?.code === 'HOST_REQUIRED' ? 403 : 409);
  return json({ ok: true, status: 'revealed' });
}

async function closeRound(supabase: any, userId: string, roomId: string, roomRoundId: string) {
  const { data, error } = await supabase.rpc('close_room_round_atomic', {
    p_room_id: roomId, p_round_id: roomRoundId, p_user_id: userId,
  });
  if (error) return json({ error: 'الخدمة غير متاحة مؤقتاً، حاول مرة أخرى.', code: 'SERVICE_UNAVAILABLE' }, 503);
  if (!data?.ok) return json({ error: 'الجولة غير موجودة أو مغلقة مسبقاً.', code: data?.code }, data?.code === 'HOST_REQUIRED' ? 403 : 409);
  return json({ ok: true, status: 'closed' });
}

async function leaderboard(supabase: any, userId: string, roomId: string) {
  if (!roomId) return json({ error: 'roomId required' }, 400);

  const access = await isRoomParticipant(supabase, roomId, userId);
  if (!access.exists) return json({ error: 'Room not found' }, 404);
  if (!access.allowed) return json({ error: 'Not a room participant' }, 403);

  const { data: answers } = await supabase
    .from('room_answers')
    .select('user_id, points, bonus, profiles:user_id(username, display_name, avatar_url)')
    .eq('room_id', roomId);

  const map = new Map<string, { userId: string; name: string; score: number; avatarUrl: string | null }>();
  for (const a of answers ?? []) {
    const prev = map.get(a.user_id);
    const add = (a.points ?? 0) + (a.bonus ?? 0);
    if (prev) {
      prev.score += add;
    } else {
      map.set(a.user_id, {
        userId: a.user_id,
        name: a.profiles?.display_name || a.profiles?.username || 'لاعب',
        score: add,
        avatarUrl: a.profiles?.avatar_url ?? null,
      });
    }
  }

  const board = [...map.values()].sort((a, b) => b.score - a.score);
  return json({ leaderboard: board });
}
