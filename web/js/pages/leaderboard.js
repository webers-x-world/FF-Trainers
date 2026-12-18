import { db, collection, query, doc, onSnapshot } from '../firebase.js';
import { state } from '../store.js';
import { html, raw } from '../ui.js';
import { watchQuery } from './_shared.js';

export default function leaderboard(root) {
  const S = { tab: 'global', global: null, boards: [], pick: '' };
  root.innerHTML = html`<div class="pagehead"><h1>Leaderboard</h1><p>Top players across all tournaments, plus standings for each event.</p></div>
    <div class="tabs" role="tablist"><button class="tab on" role="tab" data-tab="global">Top players</button><button class="tab" role="tab" data-tab="event">By tournament</button></div><div id="body"><div class="skel"></div></div>`.s;

  function draw() {
    root.querySelectorAll('.tab').forEach((b) => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    const body = root.querySelector('#body'); const me = state.user?.uid;
    if (S.tab === 'global') {
      const rows = S.global?.rows || [];
      body.innerHTML = rows.length ? html`<div class="tablewrap"><table><thead><tr><th>#</th><th>Player</th><th class="num">Events</th><th class="num">Wins</th><th class="num">Kills</th><th class="num">Points</th></tr></thead><tbody>
        ${rows.map((r) => html`<tr ${r.uid === me ? raw('style="background:rgba(240,0,22,.08)"') : ''}><td><span class="rank r${r.rank}">${r.rank}</span></td><td><b>${r.ign || 'Player'}</b>${r.uid === me ? html` <span class="badge red">You</span>` : ''}</td><td class="num">${r.tournaments}</td><td class="num">${r.wins}</td><td class="num">${r.kills}</td><td class="num"><b>${r.points}</b></td></tr>`)}</tbody></table></div>`.s
        : '<div class="empty"><b>No rankings yet</b>Play a tournament to get on the board.</div>';
    } else {
      const boards = S.boards.filter((b) => b.matchesPlayed > 0);
      if (!S.pick && boards[0]) S.pick = boards[0].tournamentId;
      const cur = boards.find((b) => b.tournamentId === S.pick);
      body.innerHTML = boards.length ? html`<div class="field" style="max-width:420px"><label for="pick">Tournament</label><select id="pick">${boards.map((b) => html`<option value="${b.tournamentId}" ${b.tournamentId === S.pick ? raw('selected') : ''}>${b.tournamentTitle}</option>`)}</select></div>
        <div class="tablewrap"><table><thead><tr><th>#</th><th>Name</th><th class="num">Wins</th><th class="num">Kills</th><th class="num">Points</th></tr></thead><tbody>
        ${(cur?.rows || []).map((r) => html`<tr><td><span class="rank r${r.rank}">${r.rank}</span></td><td>${r.name}</td><td class="num">${r.wins}</td><td class="num">${r.kills}</td><td class="num"><b>${r.points}</b></td></tr>`)}</tbody></table></div>`.s
        : '<div class="empty"><b>No tournament standings yet</b></div>';
      body.querySelector('#pick')?.addEventListener('change', (e) => { S.pick = e.target.value; draw(); });
    }
  }
  const onClick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { S.tab = b.dataset.tab; draw(); } };
  root.addEventListener('click', onClick);
  const unsubs = [
    onSnapshot(doc(db, 'globalLeaderboard', 'current'), (s) => { S.global = s.exists() ? s.data() : { rows: [] }; draw(); }, () => { S.global = { rows: [] }; draw(); }),
    watchQuery(query(collection(db, 'leaderboards')), (l) => { S.boards = l.sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0)); draw(); }),
  ];
  return () => { root.removeEventListener('click', onClick); unsubs.forEach((u) => u()); };
}
