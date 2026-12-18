import { db, collection, query, where, doc, onSnapshot } from '../firebase.js';
import { state, subscribe } from '../store.js';
import { html, fmtDate, fmtShort, regBadge, MODE_LABEL, VERSION_LABEL, timeLeft } from '../ui.js';
import { watchQuery } from './_shared.js';

const LIVE = ['pending_payment', 'pending', 'approved'];

export default function dashboard(root) {
  const S = { regs: [], tournaments: {}, me: null, notifs: [] };
  const tUnsubs = new Map();
  root.innerHTML = '<div id="d"></div>';

  function draw() {
    const p = state.profile; if (!p) { root.querySelector('#d').innerHTML = '<div class="skel"></div>'; return; }
    const live = S.regs.filter((r) => LIVE.includes(r.status));
    const approved = live.filter((r) => r.status === 'approved');
    const upcoming = approved.map((r) => ({ r, t: S.tournaments[r.tournamentId] })).filter((x) => x.t && ['upcoming', 'registration_open', 'registration_closed', 'live'].includes(x.t.status))
      .sort((a, b) => (a.t.startsAt?.toMillis?.() || 0) - (b.t.startsAt?.toMillis?.() || 0));
    const next = upcoming[0];
    root.querySelector('#d').innerHTML = html`
      <div class="pagehead flex between"><div><h1>Hey, ${p.ign || p.fullName?.split(' ')[0] || 'Player'}</h1><p>${p.profileComplete ? `${VERSION_LABEL[p.gameVersion]} · UID ${p.ffUid}` : 'Finish your profile to start registering.'}</p></div>
        <a class="btn ghost" href="#/profile">Edit profile</a></div>
      ${!p.profileComplete ? html`<div class="card" style="border-color:var(--red)"><h3>Complete your profile</h3><p class="muted">We need your Free Fire UID, in-game name and game version before you can join a tournament.</p><a class="btn" href="#/profile">Complete now</a></div>` : ''}
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-top:1rem">
        <div class="card"><div class="muted small">Registrations</div><div style="font:700 2.2rem var(--font-h)">${live.length}</div></div>
        <div class="card"><div class="muted small">Approved</div><div style="font:700 2.2rem var(--font-h)">${approved.length}</div></div>
        <div class="card"><div class="muted small">Global points</div><div style="font:700 2.2rem var(--font-h)">${S.me ? S.me.points : 0}</div></div>
        <div class="card"><div class="muted small">Kills / Wins</div><div style="font:700 2.2rem var(--font-h)">${S.me ? `${S.me.kills} / ${S.me.wins}` : '0 / 0'}</div></div>
      </div>
      <div class="section"><div class="head"><h2>Next match</h2></div>
        ${next ? html`<a class="card" href="#/tournament/${next.t.id}" style="display:block"><div class="flex between"><div><h3 style="margin:0">${next.t.title}</h3><div class="muted small">${MODE_LABEL[next.t.mode]} · ${fmtDate(next.t.startsAt)}</div></div><span class="badge ok">Starts in ${timeLeft(next.t.startsAt)}</span></div><p class="muted small" style="margin:.6rem 0 0">Open to view the schedule and room details once released.</p></a>`
        : html`<div class="empty"><b>Nothing scheduled</b>Register for a tournament and it will show up here.<br><br><a class="btn" href="#/br">Find a tournament</a></div>`}</div>
      <div class="section"><div class="head"><h2>Recent notifications</h2><a class="muted small" href="#/notifications">View all →</a></div>
        ${S.notifs.length ? html`<div class="card" style="padding:0;overflow:hidden">${S.notifs.slice(0, 4).map((n) => html`<a class="notif ${n.read ? '' : 'unread'}" href="${n.link || '#/notifications'}"><div><b>${n.title}</b><div class="muted small">${n.body}</div></div></a>`)}</div>` : html`<div class="empty">No notifications yet.</div>`}</div>
      <div class="section"><div class="head"><h2>Quick links</h2></div><div class="flex"><a class="btn ghost" href="#/my">My tournaments</a><a class="btn ghost" href="#/payments">Payment history</a><a class="btn ghost" href="#/leaderboard">Leaderboard</a><a class="btn ghost" href="#/support">Support</a></div></div>`.s;
  }

  const uid = state.user.uid;
  const unsubs = [
    watchQuery(query(collection(db, 'registrations'), where('uid', '==', uid)), (l) => {
      S.regs = l;
      l.forEach((r) => { // listen to each tournament I am in, so changes made in the Controller show up instantly
        if (tUnsubs.has(r.tournamentId)) return;
        tUnsubs.set(r.tournamentId, onSnapshot(doc(db, 'tournaments', r.tournamentId), (s) => { if (s.exists()) S.tournaments[s.id] = { id: s.id, ...s.data() }; draw(); }, () => {}));
      });
      draw();
    }),
    watchQuery(query(collection(db, 'notifications'), where('uid', '==', uid)), (l) => { S.notifs = l.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)); draw(); }),
    onSnapshot(doc(db, 'globalLeaderboard', 'current'), (s) => { S.me = s.exists() ? (s.data().rows || []).find((r) => r.uid === uid) || null : null; draw(); }, () => {}),
    subscribe(() => draw()),
  ];
  draw();
  return () => { unsubs.forEach((u) => u()); tUnsubs.forEach((u) => u()); };
}
