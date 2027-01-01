import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Bell, CheckCheck, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ScreenShell } from '../../components/layout/ScreenShell';
import {
  listNotifications,
  markNotificationRead,
  type UserNotification,
} from '../../services/notifications/notificationApi';

export function NotificationsScreen() {
  const [items, setItems] = useState<UserNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await listNotifications());
    } catch {
      setError('تعذر تحميل الإشعارات. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const markRead = async (item: UserNotification) => {
    if (item.read_at) return;
    try {
      await markNotificationRead(item.id);
      setItems((current) => current.map((entry) =>
        entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry
      ));
    } catch {
      setError('تعذر تحديث حالة الإشعار.');
    }
  };

  return (
    <ScreenShell className="mx-auto max-w-2xl px-4 pb-12 pt-5 sm:px-6">
      <header className="mb-6 flex items-center justify-between">
        <Link to="/home" className="q-btn icon-button" aria-label="العودة للرئيسية"><ArrowRight className="h-5 w-5" /></Link>
        <div className="text-right">
          <p className="eyebrow">مركز التنبيهات</p>
          <h1 className="font-display text-2xl font-black text-white">إشعاراتك</h1>
        </div>
        <button type="button" onClick={() => void refresh()} className="q-btn icon-button" aria-label="تحديث الإشعارات" disabled={loading}>
          <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
        </button>
      </header>

      {error && <p role="alert" className="mb-4 rounded-xl border border-red-400/20 bg-red-950/30 p-3 text-sm text-red-200">{error}</p>}
      {loading && <p className="q-card p-5 text-center text-sm text-white/60">جارٍ تحميل الإشعارات…</p>}
      {!loading && !items.length && (
        <div className="q-card flex flex-col items-center gap-3 p-8 text-center">
          <Bell className="h-9 w-9 text-white/40" />
          <h2 className="font-bold text-white">لا توجد إشعارات بعد</h2>
          <p className="text-sm text-white/50">ستظهر هنا تنبيهات حسابك ومكافآتك وتحديثات المنافسات عند وصولها.</p>
        </div>
      )}
      <div className="space-y-3">
        {items.map((item) => (
          <article key={item.id} className={`q-card p-4 text-right ${item.read_at ? 'opacity-75' : 'border-amber-300/25'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-bold text-white">{item.title}</h2>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-white/70">{item.body}</p>
                <time className="mt-3 block text-[11px] text-white/40" dateTime={item.created_at}>
                  {new Date(item.created_at).toLocaleString('ar-EG')}
                </time>
              </div>
              {!item.read_at && (
                <button type="button" onClick={() => void markRead(item)} className="q-btn shrink-0 px-3 py-2 text-xs" aria-label="تحديد كمقروء">
                  <CheckCheck className="h-4 w-4" />
                  مقروء
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </ScreenShell>
  );
}
