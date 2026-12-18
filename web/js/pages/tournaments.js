import { db, collection, query, where } from '../firebase.js';
import { html, MODE_LABEL, VERSION_LABEL, effectiveStatus, gameLabel } from '../ui.js';
import { watchQuery, tournamentCard, byStart } from './_shared.js';

const MODES = { BR: ['solo', 'duo', 'squad'], CS: ['cs1v1', 'cs2v2', 'cs4v4'] };
const STATUSES = [['all', 'All'], ['registration_open', 'Open'], ['upcoming', 'Upcoming'], ['live', 'Live'], ['completed', 'Completed']];

export default function tournaments(root, { game }) {
  const f = { mode: 'all', version: 'all', status: 'all' };
  let all = [];
  root.innerHTML = html`<div class="pagehead"><h1>${gameLabel(game)}</h1><p>${game === 'BR' ? 'Drop in, loot up and outlast everyone. Solo, Duo and Squad tournaments.' : 'Fast 1v1, 2v2 and 4v4 rounds. Buy, plan and win the round.'}</p></div>
    <div id="filters"></div><div class="grid cols" id="list"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>`.s;

  const chip = (group, val, label) => html`<button class="chip ${f[group] === val ? 'on' : ''}" data-g="${group}" data-v="${val}" aria-pressed="${f[group] === val}">${label}</button>`;
  function draw() {
    root.querySelector('#filters').innerHTML = html`
      <div class="chips" role="group" aria-label="Mode">${chip('mode', 'all', 'All modes')}${MODES[game].map((m) => chip('mode', m, MODE_LABEL[m]))}</div>
      <div class="chips" role="group" aria-label="Game version">${chip('version', 'all', 'Any version')}${chip('version', 'FF', VERSION_LABEL.FF)}${chip('version', 'FF_MAX', VERSION_LABEL.FF_MAX)}</div>
      <div class="chips" role="group" aria-label="Status">${STATUSES.map(([v, l]) => chip('status', v, l))}</div>`.s;
    const rows = byStart(all).filter((t) => (f.mode === 'all' || t.mode === f.mode)
      && (f.version === 'all' || t.gameVersion === f.version || t.gameVersion === 'BOTH')
      && (f.status === 'all' || effectiveStatus(t) === f.status));
    // Newest-first for finished events, soonest-first otherwise.
    if (f.status === 'completed') rows.reverse();
    root.querySelector('#list').innerHTML = rows.length ? rows.map((t) => tournamentCard(t).s).join('')
      : html`<div class="empty" style="grid-column:1/-1"><b>No tournaments found</b>${all.length ? 'Try different filters.' : 'Nothing has been published yet. Check back soon.'}</div>`.s;
  }
  root.onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; f[b.dataset.g] = b.dataset.v; draw(); };

  const off = watchQuery(query(collection(db, 'tournaments'), where('published', '==', true), where('game', '==', game)), (list) => { all = list; draw(); },
    () => { root.querySelector('#list').innerHTML = '<div class="empty" style="grid-column:1/-1"><b>Could not load tournaments</b>Please reload.</div>'; });
  return () => { off(); root.onclick = null; };
}
