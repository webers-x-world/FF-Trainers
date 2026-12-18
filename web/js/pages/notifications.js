import { db, collection, query, where, orderBy, limit, doc, updateDoc, writeBatch } from '../firebase.js';
import { state } from '../store.js';
import { html, raw, fmtDate, toast, busy } from '../ui.js';
import { watchQuery } from './_shared.js';

const ICON = { room: '🔑', result: '🏆', registration: '📝', payment: '💳', schedule: '🗓️', tournament: '🎮', announcement: '📣', support: '💬' };

export default function notifications(root) {
  let list = [];
  root.innerHTML = html`<div class="pagehead flex between"><div><h1>Notifications</h1><p>Room releases, approvals, results and announcements.</p></div><button class="btn ghost sm" id="all">Mark all as read</button></div><div class="card" style="padding:0;overflow:hidden" id="l"><div class="skel" style="min-height:160px"></div></div>`.s;

  function draw() {
    const el = root.querySelector('#l');
    el.innerHTML = list.length ? list.map((n) => html`<div class="notif ${n.read ? '' : 'unread'}" role="button" tabindex="0" data-id="${n.id}" data-link="${n.link || ''}">
      <div style="font-size:1.4rem" aria-hidden="true">${ICON[n.type] || '🔔'}</div><div style="flex:1"><div class="flex between"><b>${n.title}</b><span class="muted small">${fmtDate(n.createdAt)}</span></div><div class="muted small" style="white-space:pre-wrap">${n.body}</div></div></div>`.s).join('')
      : '<div class="empty" style="border:0"><b>All quiet</b>You will be notified here about approvals, room details and results.</div>';
    root.querySelector('#all').disabled = !list.some((n) => !n.read);
  }
  async function open(el) {
    const n = list.find((x) => x.id === el.dataset.id);
    if (n && !n.read) { try { await updateDoc(doc(db, 'notifications', n.id), { read: true }); } catch { /* non-critical */ } }
    if (el.dataset.link && el.dataset.link.startsWith('#/')) location.hash = el.dataset.link;
  }
  const onClick = (e) => { const el = e.target.closest('.notif'); if (el) open(el); };
  const onKey = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('notif')) { e.preventDefault(); open(e.target); } };
  root.addEventListener('click', onClick); root.addEventListener('keydown', onKey);
  root.querySelector('#all').onclick = (e) => busy(e.currentTarget, async () => {
    const b = writeBatch(db); list.filter((n) => !n.read).slice(0, 400).forEach((n) => b.update(doc(db, 'notifications', n.id), { read: true }));
    await b.commit(); toast('All caught up', 'ok');
  });
  const off = watchQuery(query(collection(db, 'notifications'), where('uid', '==', state.user.uid), orderBy('createdAt', 'desc'), limit(60)), (l) => { list = l; draw(); },
    () => { root.querySelector('#l').innerHTML = '<div class="empty" style="border:0"><b>Could not load notifications</b></div>'; });
  return () => { off(); root.removeEventListener('click', onClick); root.removeEventListener('keydown', onKey); };
}
