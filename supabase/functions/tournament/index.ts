/**
 * Tournament / دوري الأبطال
 * actions: list | get | join | leave | my_entry | standings | generate_bracket | report_result | finalize | distribute_prizes | archive | create_next
 *
 * When registration reaches max_players → auto generate single-elim bracket + status=active
 */

import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders, handleCors, serveWithCors } from '../_shared/cors.ts';
import { readJsonWithLimit } from '../_shared/webhookGuard.ts';
import { enforceRequestRateLimit } from '../_shared/rateLimit.ts';
import { buildRoundRobinRows, buildSingleEliminationRows, chunkTournamentRows, nextPowerOf2 } from '../_shared/tournamentBracket.ts';


function isTournamentAdmin(userId: string): boolean {
  const raw = Deno.env.get('TOURNAMENT_ADMIN_IDS') || '';
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return ids.includes(userId);
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Fisher-Yates */
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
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
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
    if (authErr || !user) return json({ error: 'Invalid token' }, 401);

    const body = await readJsonWithLimit<any>(req, 64 * 1024, 3000);
    const action = body.action as string;
    const rate = await enforceRequestRateLimit(supabase, req, user.id, `tournament:${action || 'unknown'}`, 20, 60);
    if (!rate.allowed) return json({ error: 'تم تجاوز حد الطلبات، حاول بعد قليل.', code: 'RATE_LIMITED', resetAt: rate.resetAt }, 429);

    if (action === 'list') {
      const { data, error } = await supabase.rpc('list_tournaments_with_entry_counts');
      if (error) return json({ error: 'تعذر إتمام العملية حالياً.', code: 'DATABASE_ERROR' }, 500);

      const withCounts = (data ?? []).slice(0, 50).map((row: any) => ({
        ...(row.tournament ?? {}),
        entriesCount: Number(row.entries_count ?? 0),
      }));
      return json({ tournaments: withCounts });
    }

    if (action === 'get') {
      const id = body.tournamentId;
      const { data: t, error } = await supabase.from('tournaments').select('*').eq('id', id).single();
      if (error || !t) return json({ error: 'Not found' }, 404);
      const { data: entries } = await supabase
        .from('tournament_entries')
        .select('*, profile:profiles(id, username, display_name, avatar_url)')
        .eq('tournament_id', id)
        .order('points', { ascending: false })
        .limit(200);
      const { data: matches } = await supabase
        .from('tournament_matches')
        .select('*')
        .eq('tournament_id', id)
        .order('round_number')
        .order('created_at')
        .limit(500);
      let teams: any[] = [];
      let visibleMatches: any[] = matches ?? [];
      if (t.competition_mode === 'team_league') {
        const { data } = await supabase.from('tournament_teams')
          .select('*, team:teams(id, name)')
          .eq('tournament_id', id)
          .order('points', { ascending: false })
          .order('wins', { ascending: false })
          .limit(200);
        teams = data ?? [];
        const teamByEntryId = new Map(teams.map((entry: any) => [entry.id, entry.team?.name ?? 'فريق']));
        const { data: memberships } = await supabase.from('tournament_team_members')
          .select('tournament_team_id')
          .eq('user_id', user.id)
          .in('tournament_team_id', teams.map((entry: any) => entry.id));
        const myEntryIds = new Set((memberships ?? []).map((row: any) => row.tournament_team_id));
        visibleMatches = (matches ?? []).map((fixture: any) => ({
          ...fixture,
          team_a_name: teamByEntryId.get(fixture.team_a_id) ?? 'فريق غير معروف',
          team_b_name: teamByEntryId.get(fixture.team_b_id) ?? 'فريق غير معروف',
          canParticipate: myEntryIds.has(fixture.team_a_id) || myEntryIds.has(fixture.team_b_id),
        }));
      }
      return json({ tournament: t, entries: entries ?? [], teams, matches: visibleMatches });
    }

    if (action === 'team_join') {
      const tournamentId = String(body.tournamentId ?? '');
      const teamId = String(body.teamId ?? '');
      if (!tournamentId || !teamId) return json({ error: 'tournamentId and teamId required' }, 400);
      const { data, error } = await supabase.rpc('join_tournament_team_atomic', { p_tournament_id: tournamentId, p_team_id: teamId, p_user_id: user.id });
      if (error) {
        const insufficientXp = error.message.includes('INSUFFICIENT_XP');
        const sizeMismatch = error.message.includes('TEAM_SIZE_MISMATCH');
        return json({
          error: insufficientXp ? 'رصيد XP غير كافٍ لتذكرة الدوري.' : sizeMismatch ? 'يجب أن تتساوى أحجام الفرق المسجلة في هذا الدوري لضمان تكافؤ التصويت.' : 'تعذر الانضمام حالياً.',
          code: insufficientXp ? 'INSUFFICIENT_XP' : sizeMismatch ? 'TEAM_SIZE_MISMATCH' : 'JOIN_FAILED',
        }, insufficientXp ? 400 : 409);
      }
      return json(data);
    }

    if (action === 'team_standings') {
      const tournamentId = String(body.tournamentId ?? '');
      const { data, error } = await supabase.from('tournament_teams').select('*, team:teams(id, name)').eq('tournament_id', tournamentId).order('points', { ascending: false }).order('wins', { ascending: false }).order('losses', { ascending: true }).limit(200);
      if (error) return json({ error: 'تعذر إتمام العملية حالياً.', code: 'DATABASE_ERROR' }, 500);
      return json({ standings: data ?? [] });
    }

    if (action === 'generate_team_schedule') {
      const tournamentId = String(body.tournamentId ?? '');
      const { data: owned } = await supabase.from('tournament_teams').select('team_id, team:teams!inner(owner_id)').eq('tournament_id', tournamentId).eq('team.owner_id', user.id).limit(1).maybeSingle();
      if (!owned && !isTournamentAdmin(user.id)) return json({ error: 'قائد فريق مسجل أو مدير البطولة فقط', code: 'FORBIDDEN' }, 403);
      const { data, error } = await supabase.rpc('generate_team_round_robin', { p_tournament_id: tournamentId });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (action === 'report_team_result') {
      const fixtureId = String(body.tournamentMatchId ?? '');
      const winnerTeamId = body.winnerTeamId ? String(body.winnerTeamId) : null;
      const isDraw = body.isDraw === true;
      const { data, error } = await supabase.rpc('report_tournament_team_result', { p_tournament_match_id: fixtureId, p_user_id: user.id, p_winner_team_id: winnerTeamId, p_is_draw: isDraw });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (action === 'start_team_match') {
      const fixtureId = String(body.tournamentMatchId ?? '');
      const { data, error } = await supabase.rpc('start_tournament_team_match', { p_tournament_match_id: fixtureId, p_user_id: user.id });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (action === 'join') {
      const tournamentId = body.tournamentId as string;
      const { data: target } = await supabase.from('tournaments').select('competition_mode').eq('id', tournamentId).maybeSingle();
      if (target?.competition_mode === 'team_league') return json({ error: 'هذه بطولة فرق — استخدم team_join', code: 'TEAM_TOURNAMENT' }, 400);
      const { data: joined, error: joinErr } = await supabase.rpc('join_tournament_atomic', { p_tournament_id: tournamentId, p_user_id: user.id });
      if (joinErr) return json({ error: joinErr.message.includes('INSUFFICIENT') ? 'الرصيد غير كافٍ.' : 'تعذر الانضمام حالياً.', code: joinErr.message.includes('INSUFFICIENT') ? 'INSUFFICIENT_COINS' : 'JOIN_FAILED' }, joinErr.message.includes('INSUFFICIENT') ? 400 : 409);
      const { data: t } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
      if (!t) return json({ error: 'Tournament not found' }, 404);
      const { count: afterCount } = await supabase.from('tournament_entries').select('*', { count: 'exact', head: true }).eq('tournament_id', tournamentId);
      let bracket = null;
      let bracketClaimed = false;
      if ((afterCount ?? 0) >= t.max_players) {
        const { data: claim, error: claimError } = await supabase.rpc('claim_tournament_bracket_generation', {
          p_tournament_id: tournamentId,
        });
        if (claimError) return json({ error: 'تعذر حجز بدء البطولة بأمان.', code: 'BRACKET_CLAIM_FAILED' }, 503);
        bracketClaimed = claim?.claimed === true;
        if (bracketClaimed) {
          try {
            bracket = await generateBracket(supabase, tournamentId, true);
            const generatedMatches = Array.isArray(bracket) ? bracket : bracket?.matches;
            const expectedMatches = t.format === 'round_robin'
              ? (afterCount ?? 0) * ((afterCount ?? 0) - 1) / 2
              : nextPowerOf2(afterCount ?? 0) - 1;
            if (!generatedMatches || generatedMatches.length !== expectedMatches) {
              throw new Error('BRACKET_MATCH_COUNT_MISMATCH');
            }
          } catch (generationError) {
            const { error: releaseError } = await supabase.rpc('release_tournament_bracket_generation', {
              p_tournament_id: tournamentId,
            });
            console.error('[tournament] bracket generation failed', generationError, releaseError);
            return json({ error: 'تعذر إنشاء شبكة البطولة بأمان، حاول مجددًا.', code: 'BRACKET_GENERATION_FAILED' }, 503);
          }
        }
      }
      return json({ ok: true, entryFee: joined?.entryFee ?? t.entry_coins, alreadyJoined: joined?.alreadyJoined ?? false, filled: afterCount, maxPlayers: t.max_players, bracketGenerated: !!bracket, bracket });
    }

    if (action === 'start_bracket_match') {
      const tournamentMatchId = body.tournamentMatchId as string;
      const { data, error } = await supabase.rpc('start_bracket_match', { p_tournament_match_id: tournamentMatchId, p_user_id: user.id });
      if (error) return json({ error: 'تعذر تنفيذ الطلب.', code: 'REQUEST_REJECTED' }, 400);
      return json(data);
    }

    if (action === 'leave') {
      const tournamentId = body.tournamentId as string;
      const { data: t } = await supabase.from('tournaments').select('status').eq('id', tournamentId).single();
      if (t?.status !== 'registration') return json({ error: 'لا يمكن الانسحاب بعد بدء الدوري' }, 400);
      await supabase
        .from('tournament_entries')
        .delete()
        .eq('tournament_id', tournamentId)
        .eq('user_id', user.id);
      return json({ ok: true });
    }

    if (action === 'standings') {
      const tournamentId = body.tournamentId as string;
      const { data } = await supabase
        .from('tournament_entries')
        .select('*, profile:profiles(username, display_name, avatar_url)')
        .eq('tournament_id', tournamentId)
        .order('points', { ascending: false })
        .order('wins', { ascending: false })
        .limit(200);
      return json({ standings: data ?? [] });
    }

    if (action === 'my_entry') {
      const tournamentId = body.tournamentId as string;
      const { data } = await supabase
        .from('tournament_entries')
        .select('*')
        .eq('tournament_id', tournamentId)
        .eq('user_id', user.id)
        .maybeSingle();
      return json({ entry: data });
    }

    if (action === 'generate_bracket') {
      // admin gate generate_bracket
      if (!isTournamentAdmin(user.id)) {
        return json({ error: 'Admin only', code: 'FORBIDDEN' }, 403);
      }

      const tournamentId = body.tournamentId as string;
      const { data: t } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
      if (!t) return json({ error: 'Not found' }, 404);
      // Allow manual generate if registration and at least 2 players
      const bracket = await generateBracket(supabase, tournamentId, body.force === true);
      if (!bracket) return json({ error: 'تعذر توليد الشبكة — تحقق من عدد اللاعبين' }, 400);
      return json({ ok: true, bracket });
    }

    if (action === 'report_result') {
      // Non-admin result reporters are checked against match participants below.

      const matchRowId = body.tournamentMatchId as string;
      const winnerId = body.winnerId as string;
      // Validate winner is one of the two players in this tournament match
      const { data: tmCheck } = await supabase.from('tournament_matches').select('*').eq('id', matchRowId).single();
      if (tmCheck && winnerId && winnerId !== tmCheck.player_a && winnerId !== tmCheck.player_b) {
        return json({ error: 'winnerId must be player_a or player_b' }, 400);
      }
      if (!isTournamentAdmin(user.id)) {
        // only participants can report
        if (user.id !== tmCheck?.player_a && user.id !== tmCheck?.player_b) {
          return json({ error: 'Only match participants or admin can report' }, 403);
        }
      }
      if (!matchRowId || !winnerId) return json({ error: 'tournamentMatchId and winnerId required' }, 400);
      const { data, error } = await supabase.rpc('report_tournament_player_result_atomic', {
        p_match_id: matchRowId,
        p_user_id: user.id,
        p_winner_id: winnerId,
      });
      if (error) return json({ error: 'تعذر تنفيذ الطلب بسبب تعارض في الحالة.', code: 'STATE_CONFLICT' }, 409);
      return json(data);
    }


    if (action === 'finalize') {
      // admin gate finalize
      if (!isTournamentAdmin(user.id)) {
        return json({ error: 'Admin only', code: 'FORBIDDEN' }, 403);
      }

      // Crown champion from last completed match / standings
      const tournamentId = body.tournamentId as string;
      const { data: trow } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
      if (!trow) return json({ error: 'Not found' }, 404);

      const { data: standings } = await supabase
        .from('tournament_entries')
        .select('user_id, points, wins')
        .eq('tournament_id', tournamentId)
        .eq('eliminated', false)
        .order('points', { ascending: false })
        .order('wins', { ascending: false })
        .limit(2);

      // Prefer final match winner if exists
      const { data: finals } = await supabase
        .from('tournament_matches')
        .select('*')
        .eq('tournament_id', tournamentId)
        .eq('status', 'completed')
        .order('round_number', { ascending: false })
        .limit(1);

      let championId = finals?.[0]?.winner_id || standings?.[0]?.user_id || null;
      let runnerId = null as string | null;
      if (standings && standings.length > 1) {
        runnerId = standings.find((s: any) => s.user_id !== championId)?.user_id ?? standings[1]?.user_id;
      }

      await supabase.from('tournaments').update({
        status: 'completed',
        champion_id: championId,
        runner_up_id: runnerId,
        updated_at: new Date().toISOString(),
      }).eq('id', tournamentId);

      return json({
        ok: true,
        championId,
        runnerUpId: runnerId,
        tournament: { ...trow, status: 'completed', champion_id: championId, runner_up_id: runnerId },
      });
    }

    if (action === 'distribute_prizes') {
      if (!isTournamentAdmin(user.id)) return json({ error: 'Admin only' }, 403);
      const { data: mode } = await supabase.from('tournaments').select('competition_mode').eq('id', body.tournamentId).maybeSingle();
      const rpcName = mode?.competition_mode === 'team_league' ? 'distribute_team_tournament_prizes' : 'distribute_tournament_prizes';
      const { data: rpcRes, error: rpcErr } = await supabase.rpc(rpcName, { p_tournament_id: body.tournamentId });
      if (rpcErr) return json({ error: 'تعذر إنشاء جدول البطولة حالياً.', code: 'SCHEDULE_GENERATION_FAILED' }, 500);
      return json(rpcRes);
    }
    if (action === 'archive') {
      // admin gate archive
      if (!isTournamentAdmin(user.id)) {
        return json({ error: 'Admin only', code: 'FORBIDDEN' }, 403);
      }

      const tournamentId = body.tournamentId as string;
      await supabase.from('tournaments').update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      }).eq('id', tournamentId).eq('status', 'completed');
      return json({ ok: true });
    }

    if (action === 'create_next') {
      // admin gate create_next
      if (!isTournamentAdmin(user.id)) {
        return json({ error: 'Admin only', code: 'FORBIDDEN' }, 403);
      }

      const tournamentId = body.tournamentId as string;
      const { data: prev } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
      if (!prev) return json({ error: 'Not found' }, 404);

      const slug = `${prev.slug}-next-${Date.now().toString(36)}`;
      const { data: next, error } = await supabase.from('tournaments').insert({
        slug,
        title: body.title || `${prev.title} — الجولة التالية`,
        description: prev.description,
        status: 'registration',
        max_players: prev.max_players,
        entry_coins: prev.entry_coins,
        entry_xp: prev.entry_xp,
        team_reward_xp: prev.team_reward_xp,
        prize_pool: prev.prize_pool,
        rounds_total: prev.rounds_total,
        format: prev.format,
        competition_mode: prev.competition_mode,
        difficulty: prev.difficulty,
        starts_at: new Date().toISOString(),
        ends_at: new Date(Date.now() + 14 * 86400000).toISOString(),
        season_label: body.seasonLabel || `S${Date.now()}`,
      }).select().single();
      if (error) return json({ error: 'تعذر إتمام العملية حالياً.', code: 'DATABASE_ERROR' }, 500);

      await supabase.from('tournaments').update({
        next_tournament_id: next.id,
        updated_at: new Date().toISOString(),
      }).eq('id', tournamentId);

      return json({ ok: true, tournament: next });
    }


    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('[tournament]', err);
    return json({ error: 'تعذر إتمام العملية حالياً.', code: 'INTERNAL_ERROR' }, 500);
  }
});

/** Single-elimination bracket with indexed matches and first-round byes. */
async function generateBracket(supabase: any, tournamentId: string, force = false) {
  const { data: tmeta } = await supabase.from('tournaments').select('format, competition_mode').eq('id', tournamentId).single();
  if (tmeta?.competition_mode === 'team_league') {
    const { data, error } = await supabase.rpc('generate_team_round_robin', { p_tournament_id: tournamentId });
    if (error) throw new Error(error.message);
    const { data: fixtures } = await supabase.from('tournament_matches').select('*').eq('tournament_id', tournamentId).order('match_index').limit(500);
    return { ...data, matches: fixtures ?? [] };
  }
  if (tmeta?.format === 'round_robin') return await generateRoundRobin(supabase, tournamentId, force);

  const { data: t } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
  if (!t) return null;
  if (t.status === 'active' && !force) {
    const { data: existing } = await supabase.from('tournament_matches').select('*').eq('tournament_id', tournamentId)
      .order('round_number').order('match_index', { ascending: true }).limit(500);
    if (existing?.length) return { matches: existing, already: true };
  }
  if (t.status !== 'registration' && !force) return null;

  const { data: entries } = await supabase.from('tournament_entries').select('user_id, seed').eq('tournament_id', tournamentId).limit(200);
  if (!entries || entries.length < 2) return null;
  const playerIds: string[] = entries.map((entry: any) => entry.user_id as string);
  const players = shuffle<string>(playerIds);
  const size = nextPowerOf2(players.length);
  const { error: deleteError } = await supabase.from('tournament_matches').delete().eq('tournament_id', tournamentId);
  if (deleteError) throw new Error(deleteError.message);
  const { error: seedError } = await supabase.rpc('update_tournament_entry_seeds_batch', {
    p_tournament_id: tournamentId,
    p_seeds: entries.map((entry: any, index: number) => ({ user_id: entry.user_id, seed: index + 1 })),
  });
  if (seedError) throw new Error(seedError.message);
  const bracketRows = buildSingleEliminationRows(tournamentId, players);
  for (const batch of chunkTournamentRows(bracketRows)) {
    const { error } = await supabase.from('tournament_matches').insert(batch);
    if (error) throw new Error(error.message);
  }
  const { error: statusError } = await supabase.from('tournaments').update({ status: 'active', updated_at: new Date().toISOString() }).eq('id', tournamentId);
  if (statusError) throw new Error(statusError.message);
  const { data: all, error: matchesError } = await supabase.from('tournament_matches').select('*').eq('tournament_id', tournamentId)
    .order('round_number').order('match_index', { ascending: true }).limit(500);
  if (matchesError) throw new Error(matchesError.message);
  return { matches: all ?? [], size, players: size };
}

async function generateRoundRobin(supabase: any, tournamentId: string, force = false) {
  const { data: t } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
  if (!t) return null;
  if (t.status === 'active' && !force) return null;
  const { data: entries } = await supabase.from('tournament_entries').select('user_id').eq('tournament_id', tournamentId).limit(200);
  const players = (entries || []).map((entry: any) => entry.user_id as string);
  if (players.length < 2) return null;
  const { error: deleteError } = await supabase.from('tournament_matches').delete().eq('tournament_id', tournamentId);
  if (deleteError) throw new Error(deleteError.message);
  const rows = buildRoundRobinRows(tournamentId, players);
  for (const batch of chunkTournamentRows(rows)) {
    const { error } = await supabase.from('tournament_matches').insert(batch);
    if (error) throw new Error(error.message);
  }
  const { error: statusError } = await supabase.from('tournaments').update({ status: 'active', updated_at: new Date().toISOString() }).eq('id', tournamentId);
  if (statusError) throw new Error(statusError.message);
  const { data: matches, error: matchesError } = await supabase.from('tournament_matches').select('*').eq('tournament_id', tournamentId)
    .order('match_index', { ascending: true }).limit(500);
  if (matchesError) throw new Error(matchesError.message);
  return matches ?? [];
}
