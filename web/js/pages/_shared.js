import { db, collection, query, where, orderBy, onSnapshot } from '../firebase.js';
import { html, raw, MODE_LABEL, VERSION_LABEL, effectiveStatus, statusBadge, inr, fmtShort, isFull } from '../ui.js';

/** Subscribe to a query; returns unsubscribe. Errors are surfaced to onError (rules denial, missing index, ...). */
export function watchQuery(q, onData, onError) {
  return onSnapshot(q, (s) => onData(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => { console.error(e); onError?.(e); });
}

export const q = { collection, query, where, orderBy, db };

const sortBy = (arr, f) => [...arr].sort((a, b) => f(a) - f(b));
export const byStart = (arr) => sortBy(arr, (t) => t.startsAt?.toMillis?.() ?? 0);

export function tournamentCard(t) {
  const st = effectiveStatus(t); const full = isFull(t);
  const pct = Math.min(100, Math.round(((t.filledSlots || 0) / t.maxSlots) * 100));
  const safeUrl = /^https:\/\//.test(t.bannerUrl || '') ? encodeURI(t.bannerUrl).replace(/['"()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`) : '';
  const bg = safeUrl ? raw(`style="background-image:linear-gradient(transparent 30%,rgba(8,8,8,.9)),url('${safeUrl}')"`) : '';
  return html`<a class="card tcard" href="#/tournament/${t.id}">
    <div class="banner" ${bg}>
      <span class="g">${t.game}</span>
      <div class="tl"><span class="badge red">${MODE_LABEL[t.mode]}</span><span class="badge">${VERSION_LABEL[t.gameVersion]}</span></div>
      <div class="tr">${statusBadge(st)}</div>
    </div>
    <div class="body">
      <h3>${t.title}</h3>
      <div class="muted small">${fmtShort(t.startsAt)} · ${t.map || (t.game === 'BR' ? 'Battle Royale' : 'Clash Squad')}</div>
      <div class="kv"><div><b>${inr(t.entryFee)}</b><span>Entry</span></div><div><b>${t.prizePool ? inr(t.prizePool) : '—'}</b><span>Prize pool</span></div><div><b>${t.filledSlots || 0}/${t.maxSlots}</b><span>${full ? 'Full' : 'Slots'}</span></div></div>
      <div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
    </div></a>`;
}
