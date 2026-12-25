import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/index.css';
import { playSound } from './utils/sound';

const BUILD_ID = document.querySelector('meta[name="qaddaha-build"]')?.getAttribute('content') || 'runtime-unknown';
const root = document.getElementById('root');

function BootErrorScreen({ reason }: { reason: string }) {
  return (
    <main dir="rtl" className="boot-error-screen">
      <section className="boot-error-card">
        <p className="boot-kicker">QADDAHA BOOT CHECK</p>
        <h1>تعذر تشغيل قدها</h1>
        <p className="boot-copy">تم تشغيل نظام الحماية بدلاً من ترك شاشة سوداء. راجع إعدادات النشر التالية ثم أعد البناء.</p>
        <pre data-testid="boot-error">{reason}</pre>
        <p className="boot-build">build: {BUILD_ID}</p>
        <button type="button" className="q-btn q-btn-primary boot-retry" onClick={() => window.location.reload()}>إعادة المحاولة</button>
      </section>
    </main>
  );
}

function renderApp(App: React.ComponentType) {
  if (!root) throw new Error('Missing #root element');
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  );
  root.dataset.mounted = 'true';
}

function renderBootError(reason: string) {
  if (!root) return;
  ReactDOM.createRoot(root).render(<BootErrorScreen reason={reason} />);
  root.dataset.mounted = 'true';
}

function installInteractionFeedback() {
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as HTMLElement | null;
    const interactive = target?.closest('button, a, [role="button"]') as HTMLElement | null;
    if (!interactive || interactive.dataset.sound || interactive.hasAttribute('disabled') || interactive.getAttribute('aria-disabled') === 'true') return;
    playSound('click');
  }, { capture: true, passive: true });
}

function getMissingProductionEnv() {
  const env = import.meta.env;
  const runtimeEnv = typeof window !== 'undefined' ? window.__QADDAHA_ENV__ : undefined;
  const supabaseUrl = runtimeEnv?.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
  const supabaseAnonKey = runtimeEnv?.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  const missing: string[] = [];
  if (env.PROD && (!supabaseUrl || supabaseUrl.includes('placeholder'))) missing.push('VITE_SUPABASE_URL');
  if (env.PROD && (!supabaseAnonKey || supabaseAnonKey.includes('placeholder'))) missing.push('VITE_SUPABASE_ANON_KEY');
  return missing;
}

async function bootstrap() {
  // Render immediately. This prevents a failed optional import from ever leaving #root blank.
  if (root) {
    root.innerHTML = '';
    root.appendChild(Object.assign(document.createElement('div'), { innerHTML: '<div class="boot-loading-screen" dir="rtl" role="status" aria-live="polite"><div class="boot-loading-card"><div class="boot-logo-fallback">ق</div><p class="boot-kicker">QADDAHA</p><h1>قدها؟ ابدأ التحدي</h1><p>نجهز لك أول ورقة، لحظات فقط.</p><span class="boot-progress" aria-hidden="true"></span></div></div>' }).firstElementChild!);
  }

  try {
    const missing = getMissingProductionEnv();
    if (missing.length > 0) {
      renderBootError(`Missing production variables: ${missing.join(', ')}`);
      return;
    }

    // Optional shell services must never block React mounting.
    const [{ initTheme }, { initMonitoring }, { initNativeShell }] = await Promise.all([
      import('./store/themeStore'),
      import('./services/monitoring/sentry'),
      import('./app/capacitor'),
    ]);
    initTheme();
    initMonitoring();
    void initNativeShell().catch(() => undefined);

    const { default: App } = await import('./App');
    installInteractionFeedback();
    renderApp(App);
  } catch (error) {
    renderBootError(error instanceof Error ? error.message : String(error));
  }
}

void bootstrap();
