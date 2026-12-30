import { supabase } from '../supabase/client';
import { getFunctionsUrl, getSupabaseAnonKey } from '../../config/runtime';

const FUNCTIONS_URL = getFunctionsUrl();

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Not authenticated');
  const res = await fetch(`${FUNCTIONS_URL}/tournament`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: getSupabaseAnonKey(),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Tournament API failed');
  return data as T;
}

export interface Tournament {
  id: string;
  slug: string;
  title: string;
  description?: string;
  status: string;
  max_players: number;
  entry_coins: number;
  entry_xp?: number;
  team_reward_xp?: number;
  prize_pool: number;
  rounds_total: number;
  difficulty: string;
  competition_mode?: 'player' | 'team_league';
  starts_at?: string;
  ends_at?: string;
  entriesCount?: number;
  prizes_distributed?: boolean;
  champion_team_id?: string | null;
}

export async function listTournaments() {
  try {
    return await invoke<{ tournaments: Tournament[] }>({ action: 'list' });
  } catch (error) {
    if (!(error instanceof Error) || !/unknown action/i.test(error.message)) throw error;
    // Compatibility path for an older deployed function. RLS permits public
    // tournament reads; joining and prize operations remain server-authoritative.
    const { data, error: queryError } = await supabase
      .from('tournaments')
      .select('*')
      .in('status', ['registration', 'active', 'completed'])
      .order('starts_at', { ascending: false })
      .limit(20);
    if (queryError) throw new Error(queryError.message);
    return { tournaments: (data ?? []) as Tournament[] };
  }
}

export async function getTournament(tournamentId: string) {
  return invoke<{
    tournament: Tournament;
    entries: any[];
    matches: any[];
  }>({ action: 'get', tournamentId });
}

export async function joinTournament(tournamentId: string) {
  return invoke<{ ok: boolean; alreadyJoined?: boolean; entryFee?: number }>({
    action: 'join',
    tournamentId,
  });
}

export async function leaveTournament(tournamentId: string) {
  return invoke<{ ok: boolean }>({ action: 'leave', tournamentId });
}

export async function joinTeamTournament(tournamentId: string, teamId: string) {
  return invoke<{ ok: boolean; tournamentTeamId?: string; memberCount?: number; entryXp?: number }>({ action: 'team_join', tournamentId, teamId });
}

export async function getTeamTournamentStandings(tournamentId: string) {
  return invoke<{ standings: any[] }>({ action: 'team_standings', tournamentId });
}

export async function generateTeamSchedule(tournamentId: string) {
  return invoke<{ ok: boolean; generated?: number; alreadyGenerated?: boolean }>({ action: 'generate_team_schedule', tournamentId });
}

export async function reportTeamTournamentResult(tournamentMatchId: string) {
  // Winner and draw are derived inside the database from persisted participant scores.
  return invoke<{ ok: boolean; pending?: number; championTeamId?: string; teamAScore?: number; teamBScore?: number; isDraw?: boolean }>({ action: 'report_team_result', tournamentMatchId });
}

export async function startTeamTournamentMatch(tournamentMatchId: string) {
  return invoke<{ ok: boolean; matchId: string; alreadyStarted?: boolean }>({ action: 'start_team_match', tournamentMatchId });
}

export async function getStandings(tournamentId: string) {
  return invoke<{ standings: any[] }>({ action: 'standings', tournamentId });
}

export async function getMyEntry(tournamentId: string) {
  return invoke<{ entry: any | null }>({ action: 'my_entry', tournamentId });
}

export async function startBracketMatch(tournamentMatchId: string) {
  return invoke<{ ok: boolean; matchId: string; alreadyStarted?: boolean }>({
    action: 'start_bracket_match',
    tournamentMatchId,
  });
}

export async function generateBracket(tournamentId: string, force = false) {
  return invoke<{ ok: boolean; bracket: any }>({
    action: 'generate_bracket',
    tournamentId,
    force,
  });
}

export async function reportTournamentResult(tournamentMatchId: string, winnerId: string) {
  return invoke<{ ok: boolean; winnerId: string }>({
    action: 'report_result',
    tournamentMatchId,
    winnerId,
  });
}

export async function finalizeTournament(tournamentId: string) {
  return invoke<{ ok: boolean; championId?: string; runnerUpId?: string }>({
    action: 'finalize',
    tournamentId,
  });
}
export async function distributePrizes(tournamentId: string) {
  return invoke<{ ok: boolean; paid?: any[]; already?: boolean }>({
    action: 'distribute_prizes',
    tournamentId,
  });
}
export async function createNextTournament(tournamentId: string, title?: string) {
  return invoke<{ ok: boolean; tournament: any }>({
    action: 'create_next',
    tournamentId,
    title,
  });
}
