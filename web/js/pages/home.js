import { state } from '../store.js';
import { db, collection, query, where, orderBy, limit } from '../firebase.js';
import { html, fmtDate } from '../ui.js';
import { watchQuery, tournamentCard, byStart } from './_shared.js';

export default function home(root) {
  const u = state.user;
  root.innerHTML = html`
  <section class="hero">
    <div class="stack">
      <div class="tag">PLAY • COMPETE • DOMINATE</div>
      <h1>The home of <span class="r">Free Fire</span> tournaments</h1>
      <p class="muted">Battle Royale Solo, Duo &amp; Squad. Clash Squad 1v1, 2v2 &amp; 4v4. Works for Free Fire and Free Fire MAX. Register, get your room details and track results, all in one place.</p>
      <div class="flex">
        ${u ? html`<a class="btn" href="#/dashboard">My dashboard</a>` : html`<a class="btn" href="#/login">Join with Google</a>`}
        <a class="btn ghost" href="#/br">Battle Royale</a><a class="btn ghost" href="#/cs">Clash Squad</a>
      </div>
    </div>
    <img class="logo" src="/assets/logo.png" alt="FF Trainers logo" width="340" height="340">
  </section>

  <section class="section" aria-labelledby="open-h">
    <div class="head"><h2 id="open-h">Open for registration</h2><a class="muted small" href="#/br">Browse all →</a></div>
    <div class="grid cols" id="open"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>
  </section>

  <section class="section" id="ann-sec" hidden aria-labelledby="ann-h">
    <div class="head"><h2 id="ann-h">Announcements</h2></div>
    <div class="grid" id="ann"></div>
  </section>

  <section class="section" aria-labelledby="how-h">
    <div class="head"><h2 id="how-h">How it works</h2></div>
    <div class="grid cols steps">
      <div class="card step"><h3>Sign in</h3><p class="muted small">One tap with Google. No passwords to remember.</p></div>
      <div class="card step"><h3>Set up your profile</h3><p class="muted small">Add your Free Fire UID, in-game name and game version.</p></div>
      <div class="card step"><h3>Register</h3><p class="muted small">Pick a tournament. For Duo, Squad, 2v2 and 4v4 create or join a team with an invite code.</p></div>
      <div class="card step"><h3>Play &amp; track</h3><p class="muted small">Get Room ID and password when released, then follow results and leaderboards live.</p></div>
    </div>
  </section>`.s;

  const unsubs = [];
  const openQ = query(collection(db, 'tournaments'), where('published', '==', true), where('status', '==', 'registration_open'));
  unsubs.push(watchQuery(openQ, (list) => {
    const el = root.querySelector('#open'); if (!el) return;
    const upcoming = byStart(list).slice(0, 6);
    el.innerHTML = upcoming.length ? upcoming.map((t) => tournamentCard(t).s).join('')
      : html`<div class="empty" style="grid-column:1/-1"><b>No open tournaments right now</b>New tournaments are announced here as soon as they are published.</div>`.s;
  }, () => { const el = root.querySelector('#open'); if (el) el.innerHTML = '<div class="empty" style="grid-column:1/-1"><b>Could not load tournaments</b>Please check your connection and reload.</div>'; }));

  unsubs.push(watchQuery(query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(3)), (list) => {
    const sec = root.querySelector('#ann-sec'); if (!sec) return;
    sec.hidden = !list.length;
    root.querySelector('#ann').innerHTML = list.map((a) => html`<div class="card"><div class="flex between"><h3>${a.pinned ? '📌 ' : ''}${a.title}</h3><span class="muted small">${fmtDate(a.createdAt)}</span></div><p class="muted" style="margin:0;white-space:pre-wrap">${a.body}</p></div>`.s).join('');
  }));

  return () => unsubs.forEach((u2) => u2());
}
