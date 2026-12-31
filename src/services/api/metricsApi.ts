import { supabase } from '../supabase/client';
import { getFunctionsUrl, getSupabaseAnonKey } from '../../config/runtime';

const BASE = getFunctionsUrl('metrics');

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Not authenticated');
  const res = await fetch(BASE, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: getSupabaseAnonKey(),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Metrics API failed');
  return data as T;
}

export const metricsOverview = () => invoke<{ overview: { activeSeason?: { id: string; slug: string; title: string; starts_at: string; ends_at: string; reward_title: string | null } | null; [key: string]: any }; last14Days: any[]; generatedAt: string }>({ action: 'overview' });
export const metricsRebuildDay = (day?: string) => invoke({ action: 'rebuild_day', ...(day ? { day } : {}) });
export const metricsSnapshot = (payload: Record<string, unknown>) => invoke({ action: 'snapshot', ...payload });
export const metricsListSnapshots = () => invoke<{ snapshots: any[] }>({ action: 'list_snapshots' });
