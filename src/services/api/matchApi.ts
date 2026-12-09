/**
 * Client API for Match + Matchmaking + Answer Edge Functions.
 */

import { supabase } from '../supabase/client';
import { getFunctionsUrl, getSupabaseAnonKey } from '../../config/runtime';
import type { MatchState, Difficulty, AnswerResult } from '../../types';
import type { GameFormat } from '../game/gameFormats';

const FUNCTIONS_URL = getFunctionsUrl();

export interface MatchReward {
  userId: string;
  won?: boolean;
  draw?: boolean;
  xpGain?: number;
  coinGain?: number;
  coinsBalance?: number;
  profile?: {
    wins: number;
    losses: number;
    total_matches: number;
    xp: number;
    level: number;
    xp_to_next: number;
    coins: number;
    username?: string;
    display_name?: string;
  };
}

export interface MatchResponse {
  match: MatchState;
  rewards?: MatchReward[];
  journeyProgress?: {
    branch_number: number;
    leaf_number: number;
    completed_at: string;
  } | null;
  alreadySettled?: boolean;
}

export class MatchApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'MatchApiError';
    this.status = status;
    this.code = code;
  }
}

async function getAccessToken(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

async function invoke<T>(fnName: string, body: Record<string, unknown>): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new Error('Not authenticated');

  const res = await fetch(`${FUNCTIONS_URL}/${fnName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: getSupabaseAnonKey(),
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(
      res.ok
        ? `Function ${fnName} returned non-JSON`
        : `Function ${fnName} failed (${res.status}) — non-JSON body`
    );
  }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || `Function ${fnName} failed (${res.status})`;
    throw new MatchApiError(
      typeof msg === 'string' ? msg : `Function ${fnName} failed`,
      res.status,
      typeof data?.code === 'string' ? data.code : undefined
    );
  }
  return data as T;
}

export async function createSoloMatch(
  difficulty: Difficulty,
  journey: { branch: number; leaf: number },
  format: GameFormat = 'mixed',
): Promise<MatchState> {
  const data = await invoke<{ match: MatchState }>('match', {
    action: 'create_solo',
    difficulty,
    journeyBranch: journey.branch,
    journeyLeaf: journey.leaf,
    format,
  });
  return data.match;
}

export interface SoloJourneyProgressRow {
  branch_number: number;
  leaf_number: number;
  completed_at: string;
}

export async function getSoloJourneyProgress(): Promise<SoloJourneyProgressRow[]> {
  const data = await invoke<{ progress: SoloJourneyProgressRow[] }>('match', { action: 'solo_progress' });
  return data.progress;
}

export async function create1v1Match(opponentId: string): Promise<MatchState> {
  const data = await invoke<{ match: MatchState }>('match', {
    action: 'create_1v1',
    opponentId,
  });
  return data.match;
}

export async function createRematch(previousMatchId: string, difficulty: Difficulty = 'normal'): Promise<MatchState> {
  const data = await invoke<{ match: MatchState }>('match', {
    action: 'rematch', matchId: previousMatchId, difficulty,
  });
  return data.match;
}

export async function getMatch(matchId: string): Promise<MatchState> {
  const data = await invoke<{ match: MatchState }>('match', {
    action: 'get',
    matchId,
  });
  return data.match;
}

export async function startRound(matchId: string): Promise<MatchState> {
  const data = await invoke<{ match: MatchState }>('match', {
    action: 'start_round',
    matchId,
  });
  return data.match;
}

export async function nextRound(matchId: string): Promise<MatchResponse> {
  const data = await invoke<MatchResponse>('match', {
    action: 'next_round',
    matchId,
  });
  return data;
}

export async function finishMatch(matchId: string): Promise<MatchResponse> {
  const request = () => invoke<MatchResponse>('match', { action: 'finish', matchId });
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof MatchApiError) || error.code !== 'JOURNEY_PROGRESS_UNAVAILABLE') throw error;
    await new Promise((resolve) => setTimeout(resolve, 300));
    return request();
  }
}

export async function abandonMatch(matchId: string, reason: 'navigation' | 'user_exit' | 'network_failure' | 'client_error' | 'timeout' = 'navigation'): Promise<{ ok: boolean; alreadyTerminated?: boolean }> {
  return invoke<{ ok: boolean; alreadyTerminated?: boolean }>('match', { action: 'abandon', matchId, reason });
}

export async function submitAnswer(params: {
  matchId: string;
  roundId: string;
  requestId: string;
  answer: string;
  clientTimestamp: string;
}): Promise<AnswerResult & { total?: number }> {
  const data = await invoke<{ result: AnswerResult & { total?: number }; duplicate?: boolean }>(
    'answer',
    params
  );
  return data.result;
}

export type MatchmakingStatus =
  | { status: 'queued'; waitedMs?: number; message?: string }
  | { status: 'matched'; match?: { matchId: string }; matchId?: string; fallbackAi?: boolean; message?: string }
  | { status: 'timeout'; message?: string }
  | { status: 'cancelled' }
  | { status: 'idle' };

export async function joinMatchmaking(
  difficulty: Difficulty = 'normal',
  region = 'mena'
): Promise<MatchmakingStatus> {
  return invoke<MatchmakingStatus>('matchmaking', {
    action: 'join',
    difficulty,
    region,
  });
}

export async function cancelMatchmaking(): Promise<MatchmakingStatus> {
  return invoke<MatchmakingStatus>('matchmaking', { action: 'cancel' });
}

export async function getMatchmakingStatus(): Promise<MatchmakingStatus> {
  return invoke<MatchmakingStatus>('matchmaking', { action: 'status' });
}

export async function createCoupleMatch(difficulty: Difficulty = 'normal'): Promise<{ match: MatchState; coupleId?: string }> {
  return invoke('match', {
    action: 'create_couple',
    difficulty,
  });
}

export type DirectPlayer = {
  id: string;
  display_name: string;
  avatar_url?: string | null;
  last_seen_at: string;
};

export async function listDirectPlayers() {
  return invoke<{ players: DirectPlayer[] }>('match', { action: 'list_direct_players' });
}

export async function createMatchInvite(difficulty: Difficulty = 'normal', toUser?: string) {
  return invoke<{ token: string; invite: any; sharePath: string }>('match', {
    action: 'create_invite',
    difficulty,
    toUser,
  });
}
export async function respondToMatchInvite(token: string, response: 'accepted' | 'rejected') {
  return invoke<{ ok: boolean; status?: string; match?: MatchState }>('match', {
    action: 'respond_invite', token, response,
  });
}
export async function acceptMatchInvite(token: string) {
  return invoke<{ match: MatchState }>('match', {
    action: 'accept_invite',
    token,
  });
}
