import { supabase } from '../supabase/client';
import { getFunctionsUrl, getSupabaseAnonKey } from '../../config/runtime';

export interface WeeklyJourneyDay {
  date: string;
  completedSlots: number;
  complete: boolean;
}

export interface WeeklyJourneyMilestone {
  days: 3 | 5 | 7;
  completedDays: number;
  rewardCoins: number;
  rewardXp: number;
  claimed: boolean;
  canClaim: boolean;
  remainingDays: number;
}

export interface WeeklyJourneyState {
  today: string;
  weekStart: string;
  weekEnd: string;
  completedDays: number;
  currentStreak: number;
  days: WeeklyJourneyDay[];
  milestones: WeeklyJourneyMilestone[];
}

export interface WeeklyJourneyClaimResult {
  ok: boolean;
  alreadyClaimed: boolean;
  milestoneDays: 3 | 5 | 7;
  completedDays: number;
  coinsAwarded: number;
  xpAwarded: number;
  coins?: number;
  weekStart: string;
}

async function invokeEconomy<T>(body: Record<string, unknown>): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('يجب تسجيل الدخول أولاً');

  const response = await fetch(getFunctionsUrl('economy'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: getSupabaseAnonKey(),
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(payload.error ?? 'تعذر إتمام رحلة الأسبوع'));
  }
  return payload as T;
}

export async function getWeeklyJourney(): Promise<WeeklyJourneyState> {
  const state = await invokeEconomy<WeeklyJourneyState>({ action: 'weekly_journey' });
  if (
    !state ||
    !Array.isArray(state.days) ||
    state.days.length !== 7 ||
    !Array.isArray(state.milestones) ||
    ![3, 5, 7].every((days) => state.milestones.some((milestone) => milestone.days === days))
  ) {
    throw new Error('خدمة المكافآت الأسبوعية لم تكتمل بعد. حاول لاحقاً.');
  }
  return state;
}

export function claimWeeklyJourneyReward(
  milestoneDays: 3 | 5 | 7,
): Promise<WeeklyJourneyClaimResult> {
  if (![3, 5, 7].includes(milestoneDays)) {
    throw new Error('مرحلة أسبوعية غير صالحة');
  }
  return invokeEconomy<WeeklyJourneyClaimResult>({
    action: 'weekly_journey_claim',
    milestoneDays,
  });
}
