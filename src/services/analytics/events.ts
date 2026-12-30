/**
 * Production analytics — PostHog HTTP + local buffer + session metrics.
 * Enable with VITE_ANALYTICS_ENABLED=true and VITE_POSTHOG_KEY / VITE_POSTHOG_HOST
 */

import { FLAGS } from '../../config/flags';
import { BRAND } from '../../config/brand';
import { retentionSnapshot } from './retention';
import { supabase } from '../supabase/client';
import { getFunctionsUrl, getSupabaseAnonKey } from '../../config/runtime';
import { trackFirebase } from './firebaseBridge';

export type AnalyticsEvent =
  | 'install'
  | 'app_open'
  | 'onboarding_start'
  | 'onboarding_complete'
  | 'match_start'
  | 'game_format_selected'
  | 'game_format_started'
  | 'match_finish'
  | 'match_complete'
  | 'match_win'
  | 'match_loss'
  | 'match_draw'
  | 'match_abandon'
  | 'rematch_requested'
  | 'session_2_start'
  | 'latency_sample'
  | 'round_start'
  | 'answer_submit'
  | 'answer_correct'
  | 'answer_wrong'
  | 'daily_start'
  | 'daily_complete'
  | 'daily_pack_start'
  | 'daily_pack_complete'
  | 'daily_slot_complete'
  | 'invite_created'
  | 'invite_accepted'
  | 'host_create'
  | 'host_go_live'
  | 'host_end'
  | 'room_join'
  | 'soft_launch_region'
  | 'ad_impression'
  | 'ad_clicked'
  | 'ad_reward_claimed'
  | 'rewarded_complete'
  | 'rewarded_pending'
  | 'ad_skipped'
  | 'ad_failed'
  | 'ad_simulated'
  | 'billing_purchase_start'
  | 'reward_claim'
  | 'subscription_view'
  | 'subscription_start'
  | 'subscription_success'
  | 'tournament_join'
  | 'tournament_match_start'
  | 'lifeline_use'
  | 'shop_purchase'
  | 'share_result'
  | 'team_queue'
  | 'screen_view'
  | 'error_client';

type Props = Record<string, string | number | boolean | null | undefined>;

interface BufferedEvent {
  name: AnalyticsEvent;
  props: Props;
  at: string;
}

const buffer: BufferedEvent[] = [];
const SESSION_KEY = 'qaddaha_analytics_sid';

function sessionId(): string {
  try {
    let sid = sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
      sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return `s_${Date.now()}`;
  }
}


async function recordServerAppOpen() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    await fetch(getFunctionsUrl('analytics'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: getSupabaseAnonKey(),
      },
      body: JSON.stringify({ action: 'app_open', sessionId: sessionId() }),
      keepalive: true,
    });
  } catch {
    // Analytics is best-effort and must never block app startup.
  }
}

function baseProps(): Props {
  return {
    brand: BRAND.nameEn,
    app: BRAND.name,
    session_id: sessionId(),
    platform: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'unknown',
    path: typeof location !== 'undefined' ? location.pathname : undefined,
  };
}

async function sendPostHog(name: string, props: Props) {
  const key = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
  const host = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://us.i.posthog.com';
  if (!key) return;

  const payload = {
    api_key: key,
    event: name,
    properties: {
      ...baseProps(),
      ...props,
      $lib: 'qaddaha-web',
      distinct_id: props.user_id || sessionId(),
    },
    timestamp: new Date().toISOString(),
  };

  try {
    await fetch(`${host}/i/v0/e/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    });
  } catch {
    /* offline — buffer only */
  }
}

export function track(name: AnalyticsEvent, props: Props = {}) {
  const entry: BufferedEvent = {
    name,
    props: { ...baseProps(), ...props },
    at: new Date().toISOString(),
  };
  buffer.push(entry);
  if (buffer.length > 300) buffer.shift();

  if (FLAGS.analyticsEnabled) {
    void sendPostHog(name, entry.props);
    try { trackFirebase(name, entry.props as Record<string, unknown>); } catch { /* */ }
    try {
      (window as unknown as { qaddahaAnalytics?: { track: (n: string, p: Props) => void } })
        .qaddahaAnalytics?.track(name, entry.props);
    } catch {
      /* */
    }
  }

  if (import.meta.env.DEV) {
    console.debug('[analytics]', name, props);
  }
}

export function trackScreen(screen: string) {
  track('screen_view', { screen });
}

export function trackAppOpen(userId?: string) {
  // Server telemetry is the retention source of truth. Client storage is not used
  // to declare D1/D7 returns or session-2 retention.
  track('app_open', { user_id: userId });
  void recordServerAppOpen();
}

export function getRetentionSnapshot() {
  return retentionSnapshot();
}

export function getAnalyticsBuffer() {
  return [...buffer];
}

export function clearAnalyticsBuffer() {
  buffer.length = 0;
}

export function summarizeFunnel() {
  const counts: Record<string, number> = {};
  for (const e of buffer) {
    counts[e.name] = (counts[e.name] ?? 0) + 1;
  }
  const starts = counts.match_start ?? 0;
  const finishes = counts.match_finish ?? 0;
  const impressions = counts.ad_impression ?? 0;
  return {
    counts,
    matchCompletionRate: starts ? finishes / starts : null,
    adImpressions: impressions,
    bufferSize: buffer.length,
    sessionId: sessionId(),
    retention: retentionSnapshot(),
  };
}
