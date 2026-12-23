import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

function renderBootError(rootEl: HTMLElement | null, message: string): void {
  if (!rootEl) return;
  const wrapper = document.createElement('div');
  wrapper.dir = 'rtl';
  wrapper.style.minHeight = '100vh';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';
  wrapper.style.background = '#020617';
  wrapper.style.color = '#f8fafc';
  wrapper.style.padding = '24px';
  wrapper.style.fontFamily = "'Cairo', system-ui, sans-serif";

  const card = document.createElement('div');
  card.style.maxWidth = '420px';
  card.style.width = '100%';
  card.style.background = '#0f172a';
  card.style.border = '1px solid rgba(239,68,68,0.35)';
  card.style.borderRadius = '24px';
  card.style.padding = '28px';
  card.style.textAlign = 'center';

  const title = document.createElement('h1');
  title.textContent = 'تعذّر تحميل التطبيق';
  title.style.fontSize = '18px';
  title.style.fontWeight = '800';
  title.style.margin = '0 0 8px 0';

  const desc = document.createElement('p');
  desc.textContent = message;
  desc.style.fontSize = '13px';
  desc.style.color = '#94a3b8';
  desc.style.margin = '0 0 20px 0';
  desc.style.lineHeight = '1.7';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'إعادة تحميل الصفحة';
  btn.style.padding = '10px 18px';
  btn.style.borderRadius = '12px';
  btn.style.border = 'none';
  btn.style.background = '#f97316';
  btn.style.color = '#ffffff';
  btn.style.fontWeight = '700';
  btn.style.cursor = 'pointer';
  btn.addEventListener('click', () => window.location.reload());

  card.appendChild(title);
  card.appendChild(desc);
  card.appendChild(btn);
  wrapper.appendChild(card);
  rootEl.replaceChildren(wrapper);
}

// Recover cleanly with a 15s cooldown if a stale chunk fails to load after a new build
window.addEventListener('vite:preloadError', (event) => {
  try {
    const key = 'csz_preload_reloaded_at';
    const now = Date.now();
    const last = Number(window.sessionStorage.getItem(key) || '0');
    if (!last || now - last > 15000) {
      window.sessionStorage.setItem(key, String(now));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
});

const rootEl = document.getElementById('root');
try {
  if (!rootEl) {
    throw new Error('لم يتم العثور على عنصر التشغيل الرئيسي.');
  }
  rootEl.dataset.cszMounted = '1';
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
} catch (err) {
  if (rootEl) {
    delete rootEl.dataset.cszMounted;
  }
  const msg = err instanceof Error && err.message ? err.message.slice(0, 220) : 'حدث خطأ أثناء تشغيل الواجهة.';
  renderBootError(rootEl, msg);
}
