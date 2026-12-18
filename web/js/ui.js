// Tiny UI toolkit: safe HTML templating (auto-escapes everything), formatters, toast, modal.
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => MAP[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
const part = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : v === false || v == null ? '' : esc(v));
/** html`<p>${userText}</p>` -> Raw. Interpolations are escaped unless they are nested html`` results. */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += part(vals[i]); });
  return new Raw(out);
}

export const MODE_LABEL = { solo: 'Solo', duo: 'Duo', squad: 'Squad', cs1v1: '1v1', cs2v2: '2v2', cs4v4: '4v4' };
export const VERSION_LABEL = { FF: 'Free Fire', FF_MAX: 'Free Fire MAX', BOTH: 'FF + MAX' };
export const STATUS_LABEL = {
  draft: 'Draft', upcoming: 'Upcoming', registration_open: 'Registration open', registration_closed: 'Registration closed',
  live: 'Live', completed: 'Completed', cancelled: 'Cancelled',
};

const tz = 'Asia/Kolkata';
export const toDate = (ts) => (ts?.toDate ? ts.toDate() : ts ? new Date(ts) : null);
export function fmtDate(ts, withTime = true) {
  const d = toDate(ts); if (!d) return 'TBA';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) }).format(d);
}
export function fmtShort(ts) {
  const d = toDate(ts); if (!d) return 'TBA';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}
export const inr = (n) => (Number(n) > 0 ? `₹${Number(n).toLocaleString('en-IN')}` : 'Free');
export const inrAmt = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

export function timeLeft(ts) {
  const d = toDate(ts); if (!d) return '';
  let s = Math.floor((d - Date.now()) / 1000); if (s <= 0) return 'now';
  const days = Math.floor(s / 86400); s -= days * 86400; const h = Math.floor(s / 3600); s -= h * 3600; const m = Math.floor(s / 60);
  return days ? `${days}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** Effective status for display: an "open" tournament whose deadline passed or that is full reads as closed/full. */
export function effectiveStatus(t) {
  if (t.status === 'registration_open') {
    const closes = toDate(t.registrationClosesAt);
    if (closes && closes < new Date()) return 'registration_closed';
  }
  return t.status;
}
export const isFull = (t) => (t.filledSlots || 0) >= t.maxSlots;
export const gameLabel = (g) => (g === 'BR' ? 'Battle Royale' : 'Clash Squad');

export function statusBadge(status) {
  const cls = { registration_open: 'ok', live: 'live', completed: '', cancelled: 'red', registration_closed: 'warn', upcoming: 'warn' }[status] ?? '';
  return html`<span class="badge ${cls}">${status === 'live' ? '● ' : ''}${STATUS_LABEL[status] || status}</span>`;
}
export function regBadge(r) {
  const map = {
    pending_payment: ['warn', 'Payment pending'], pending: ['warn', 'Awaiting approval'], approved: ['ok', 'Approved'],
    rejected: ['red', 'Rejected'], cancelled: ['', 'Cancelled'],
  };
  const [c, l] = map[r] || ['', r];
  return html`<span class="badge ${c}">${l}</span>`;
}

export function toast(message, type = 'err') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'ok' ? 'ok' : ''}`; el.textContent = message;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'ok' ? 3500 : 6000);
}

export function confirmModal({ title, body, confirmText = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = html`<div class="modal-bg" data-bg><div class="modal" role="dialog" aria-modal="true" aria-label="${title}">
      <h3>${title}</h3><p class="muted">${body}</p>
      <div class="flex" style="justify-content:flex-end"><button class="btn ghost" data-no>Cancel</button><button class="btn ${danger ? '' : 'dark'}" data-yes>${confirmText}</button></div>
    </div></div>`.s;
    const done = (v) => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-yes]').onclick = () => done(true);
    root.querySelector('[data-no]').onclick = () => done(false);
    root.querySelector('[data-bg]').onclick = (e) => { if (e.target.dataset.bg !== undefined) done(false); };
    root.querySelector('[data-yes]').focus();
  });
}

/** Disable a button + show spinner while an async action runs. Errors become toasts. */
export async function busy(btn, fn) {
  const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  try { return await fn(); } catch (e) { toast(e.message || 'Something went wrong'); return undefined; } finally { btn.disabled = false; btn.innerHTML = label; }
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied', 'ok'); } catch { toast('Copy failed. Select and copy manually.'); }
}

export const icon = (name) => raw({
  home: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/></svg>',
  br: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg>',
  cs: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20L20 4M14 4h6v6M4 4l6 6"/><path d="M10 14l-6 6"/></svg>',
  trophy: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM7 6H4v1a3 3 0 003 3M17 6h3v1a3 3 0 01-3 3"/></svg>',
  user: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/></svg>',
  bell: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 004 0"/></svg>',
  google: '<svg width="20" height="20" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 010-9.4l-7.9-6.1a24 24 0 000 21.6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>',
}[name] || '');
