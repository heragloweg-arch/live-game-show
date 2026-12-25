import { supabase } from '../supabase/client';
import { getFunctionsUrl, getSupabaseAnonKey } from '../../config/runtime';

const DELETE_REQUEST_TIMEOUT_MS = 20_000;

export async function deleteAccount(): Promise<void> {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.access_token) throw new Error('يجب تسجيل الدخول قبل حذف الحساب.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DELETE_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(getFunctionsUrl('account'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: getSupabaseAnonKey(),
      },
      body: JSON.stringify({ action: 'delete_account', confirmation: 'DELETE_ACCOUNT' }),
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? 'تعذر حذف الحساب الآن.');
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('انتهت مهلة طلب حذف الحساب. يمكنك إعادة المحاولة بأمان؛ لن تتكرر عملية تنظيف البيانات.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
