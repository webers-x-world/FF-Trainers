import { db, collection, query, where, doc, onSnapshot } from '../firebase.js';
import { html, fmtDate, MODE_LABEL, VERSION_LABEL, gameLabel } from '../ui.js';
import { watchQuery } from './_shared.js';

export default function results(root, { id }) {
  return id ? detail(root, id) : list(root);
}

function list(root) {
  root.innerHTML = html`<div class="pagehead"><h1>Match results</h1><p>Published results for every tournament. Pick one to see each match.</p></div><div class="grid cols" id="l"><div class="skel"></div><div class="skel"></div></div>`.s;
  return watchQuery(query(collection(db, 'leaderboards')), (rows) => {
    const played = rows.filter((r) => r.matchesPlayed > 0 && r.tournamentId !== 'global').sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
    root.querySelector('#l').innerHTML = played.length ? played.map((r) => html`<a class="card" href="#/results/${r.tournamentId}"><div class="flex" style="margin-bottom:.5rem"><span class="badge red">${gameLabel(r.game)}</span><span class="badge">${MODE_LABEL[r.mode]}</span></div>
      <h3>${r.tournamentTitle}</h3><p class="muted small" style="margin:0">${r.matchesPlayed} match${r.matchesPlayed === 1 ? '' : 'es'} played · updated ${fmtDate(r.updatedAt)}</p>
      ${r.rows?.[0] ? html`<p style="margin:.7rem 0 0">🥇 <b>${r.rows[0].name}</b> <span class="muted">· ${r.rows[0].points} pts</span></p>` : ''}</a>`.s).join('')
      : html`<div class="empty" style="grid-column:1/-1"><b>No results yet</b>Results appear here as soon as matches are completed.</div>`.s;
  }, () => { root.querySelector('#l').innerHTML = '<div class="empty" style="grid-column:1/-1"><b>Could not load results</b></div>'; });
}

function detail(root, id) {
  const S = { t: undefined, results: [], lb: null };
  root.innerHTML = html`<a class="muted small" href="#/results">← All results</a><div id="d"><div class="skel"></div></div>`.s;
  function draw() {
    const d = root.querySelector('#d'); if (S.t === undefined) return;
    if (S.t === null) { d.innerHTML = '<div class="empty"><b>Tournament not found</b></div>'; return; }
    const t = S.t; const matches = [...S.results].sort((a, b) => (a.publishedAt?.toMillis?.() || 0) - (b.publishedAt?.toMillis?.() || 0));
    const team = t.teamSize > 1;
    d.innerHTML = html`<div class="pagehead"><h1>${t.title}</h1><p>${gameLabel(t.game)} · ${MODE_LABEL[t.mode]} · ${VERSION_LABEL[t.gameVersion]} · <a href="#/tournament/${id}" style="text-decoration:underline">Tournament page</a></p></div>
      <div class="section" style="margin-top:0"><div class="head"><h2>Overall standings</h2></div>
        ${S.lb?.rows?.length ? html`<div class="tablewrap"><table><thead><tr><th>#</th><th>${team ? 'Team' : 'Player'}</th><th class="num">Matches</th><th class="num">Wins</th><th class="num">Kills</th><th class="num">Points</th></tr></thead><tbody>
          ${S.lb.rows.map((r) => html`<tr><td><span class="rank r${r.rank}">${r.rank}</span></td><td><b>${r.name}</b>${team && r.members?.length ? html`<div class="muted small">${r.members.map((m) => m.ign).join(', ')}</div>` : ''}</td><td class="num">${r.matches}</td><td class="num">${r.wins}</td><td class="num">${r.kills}</td><td class="num"><b>${r.points}</b>${r.adjustment ? html` <span class="muted small">(${r.adjustment > 0 ? '+' : ''}${r.adjustment} adj)</span>` : ''}</td></tr>`)}</tbody></table></div>`
        : html`<div class="empty">Standings will appear after the first match result.</div>`}</div>
      ${matches.map((m) => html`<div class="section"><div class="head"><h2>${m.matchName}</h2><span class="muted small">Published ${fmtDate(m.publishedAt)}</span></div>
        <div class="tablewrap"><table><thead><tr><th>#</th><th>${team ? 'Team' : 'Player'}</th><th class="num">Kills</th><th class="num">Points</th></tr></thead><tbody>
        ${m.entries.map((e) => html`<tr><td><span class="rank r${e.placement}">${e.placement}</span></td><td>${e.name}</td><td class="num">${e.kills}</td><td class="num"><b>${e.points ?? e.autoPoints ?? 0}</b></td></tr>`)}</tbody></table></div></div>`)}`.s;
  }
  const unsubs = [
    onSnapshot(doc(db, 'tournaments', id), (s) => { S.t = s.exists() ? { id: s.id, ...s.data() } : null; draw(); }, () => { S.t = null; draw(); }),
    watchQuery(query(collection(db, 'matchResults'), where('tournamentId', '==', id)), (l) => { S.results = l; draw(); }),
    onSnapshot(doc(db, 'leaderboards', id), (s) => { S.lb = s.exists() ? s.data() : null; draw(); }, () => {}),
  ];
  return () => unsubs.forEach((u) => u());
}
