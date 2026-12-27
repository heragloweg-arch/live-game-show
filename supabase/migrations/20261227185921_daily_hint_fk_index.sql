-- Cover the new daily_slot_id foreign key for delete/update checks.
CREATE INDEX IF NOT EXISTS idx_ad_reward_pending_daily_slot_fk
  ON public.ad_reward_pending(daily_slot_id);
