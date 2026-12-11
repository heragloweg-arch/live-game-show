-- Supporting indexes for the already-deployed tournament batch RPCs and Edge path.
CREATE INDEX IF NOT EXISTS idx_tournament_entries_tid_points
  ON public.tournament_entries(tournament_id, points DESC, wins DESC);

CREATE INDEX IF NOT EXISTS idx_tournament_matches_tid_round_index
  ON public.tournament_matches(tournament_id, round_number, match_index, created_at);

CREATE INDEX IF NOT EXISTS idx_tournament_matches_tid_status_round
  ON public.tournament_matches(tournament_id, status, round_number);
