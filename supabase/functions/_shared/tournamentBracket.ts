export type TournamentMatchInsert = {
  tournament_id: string;
  round_number: number;
  match_index: number;
  player_a: string | null;
  player_b: string | null;
  winner_id: string | null;
  status: 'pending' | 'completed';
};

export function nextPowerOf2(value: number): number {
  let size = 1;
  while (size < value) size *= 2;
  return size;
}

/** Build a complete single-elimination bracket with first-round byes advanced. */
export function buildSingleEliminationRows(
  tournamentId: string,
  players: readonly string[],
): TournamentMatchInsert[] {
  if (players.length < 2) return [];
  const bracketSize = nextPowerOf2(players.length);
  const byeCount = bracketSize - players.length;
  const byePlayers = players.slice(0, byeCount);
  const playingPlayers = players.slice(byeCount);
  const firstRound: TournamentMatchInsert[] = [];

  for (const player of byePlayers) {
    firstRound.push({ tournament_id: tournamentId, round_number: 1, match_index: firstRound.length + 1,
      player_a: player, player_b: null, winner_id: player, status: 'completed' });
  }
  for (let index = 0; index < playingPlayers.length; index += 2) {
    firstRound.push({ tournament_id: tournamentId, round_number: 1, match_index: firstRound.length + 1,
      player_a: playingPlayers[index] ?? null, player_b: playingPlayers[index + 1] ?? null,
      winner_id: null, status: 'pending' });
  }

  const rows = [...firstRound];
  let previousRound = firstRound;
  let matchesInPreviousRound = firstRound.length;
  let roundNumber = 2;
  while (matchesInPreviousRound > 1) {
    const matchesInRound = matchesInPreviousRound / 2;
    const nextRound: TournamentMatchInsert[] = Array.from({ length: matchesInRound }, (_, index) => ({
      tournament_id: tournamentId, round_number: roundNumber, match_index: index + 1,
      player_a: null, player_b: null, winner_id: null, status: 'pending',
    }));
    if (roundNumber === 2) {
      for (let index = 0; index < previousRound.length; index += 1) {
        const winner = previousRound[index].winner_id;
        if (!winner) continue;
        const target = nextRound[Math.floor(index / 2)];
        if (!target.player_a) target.player_a = winner;
        else if (!target.player_b) target.player_b = winner;
      }
    }
    rows.push(...nextRound);
    previousRound = nextRound;
    matchesInPreviousRound = matchesInRound;
    roundNumber += 1;
  }
  return rows;
}

export function buildRoundRobinRows(tournamentId: string, players: readonly string[]): TournamentMatchInsert[] {
  const rows: TournamentMatchInsert[] = [];
  for (let first = 0; first < players.length; first += 1) {
    for (let second = first + 1; second < players.length; second += 1) {
      rows.push({ tournament_id: tournamentId, round_number: 1, match_index: rows.length + 1,
        player_a: players[first], player_b: players[second], winner_id: null, status: 'pending' });
    }
  }
  return rows;
}

export function chunkTournamentRows<T>(rows: readonly T[], batchSize = 250): T[][] {
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new RangeError('batchSize must be a positive integer');
  const batches: T[][] = [];
  for (let offset = 0; offset < rows.length; offset += batchSize) batches.push(rows.slice(offset, offset + batchSize));
  return batches;
}
