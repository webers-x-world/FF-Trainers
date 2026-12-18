import { db, collection, query, where, doc, onSnapshot } from '../firebase.js';
import { state } from '../store.js';
import { html, fmtDate, regBadge, statusBadge, effectiveStatus, MODE_LABEL, inr } from '../ui.js';
import { watchQuery } from './_shared.js';

export default function my(root) {
  const S = { regs: null, t: {} };
  const tUnsubs = new Map();
  root.innerHTML = html`<div class="pagehead"><h1>My tournaments</h1><p>Every tournament you have registered for, with live status updates.</p></div><div id="list"><div class="skel"></div></div>`.s;

  function draw() {
    if (S.regs === null) return;
    const rows = [...S.regs].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    root.querySelector('#list').innerHTML = rows.length ? html`<div class="stack">${rows.map((r) => {
      const t = S.t[r.tournamentId];
      return html`<a class="card" style="display:block" href="#/tournament/${r.tournamentId}">
        <div class="flex between"><div><h3 style="margin:0">${r.tournamentTitle}</h3>
          <div class="muted small">${MODE_LABEL[r.mode]} · ${t ? fmtDate(t.startsAt) : '…'}${r.teamName ? ` · Team ${r.teamName}` : ''} · Slot #${r.slotNo}</div></div>
          <div class="flex">${t ? statusBadge(effectiveStatus(t)) : ''}${regBadge(r.status)}${r.paymentStatus === 'paid' ? html`<span class="badge ok">Paid ${inr(r.amount)}</span>` : ''}</div></div>
        ${r.status === 'rejected' && r.reviewNote ? html`<p class="small" style="margin:.6rem 0 0;color:#ff6b79">Reason: ${r.reviewNote}</p>` : ''}
        ${r.status === 'pending_payment' ? html`<p class="small" style="margin:.6rem 0 0;color:#ffc15e">Payment pending. Open to complete it before the slot expires.</p>` : ''}
      </a>`;
    })}</div>` : html`<div class="empty"><b>No registrations yet</b>Pick a tournament and join the action.<br><br><div class="flex" style="justify-content:center"><a class="btn" href="#/br">Battle Royale</a><a class="btn ghost" href="#/cs">Clash Squad</a></div></div>`;
  }
  const off = watchQuery(query(collection(db, 'registrations'), where('uid', '==', state.user.uid)), (l) => {
    S.regs = l;
    l.forEach((r) => { if (!tUnsubs.has(r.tournamentId)) tUnsubs.set(r.tournamentId, onSnapshot(doc(db, 'tournaments', r.tournamentId), (s) => { if (s.exists()) S.t[s.id] = { id: s.id, ...s.data() }; draw(); }, () => {})); });
    draw();
  }, () => { root.querySelector('#list').innerHTML = '<div class="empty"><b>Could not load</b>Please reload.</div>'; });
  return () => { off(); tUnsubs.forEach((u) => u()); };
}
