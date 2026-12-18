'use strict';
const { DEFAULT_SCORING } = require('./constants');

/** Points for one result entry. An explicit numeric `points` override wins. */
function entryPoints(entry, scoring) {
  if (typeof entry.points === 'number' && Number.isFinite(entry.points)) return entry.points;
  const placement = Array.isArray(scoring.placement) ? scoring.placement : [];
  const place = Number(entry.placement) || 0;
  const placePts = place >= 1 && place <= placement.length ? Number(placement[place - 1]) || 0 : 0;
  return placePts + (Number(entry.kills) || 0) * (Number(scoring.perKill) || 0);
}

function scoringFor(tournament) {
  const base = DEFAULT_SCORING[tournament.game] || DEFAULT_SCORING.BR;
  return { ...base, ...(tournament.scoring || {}) };
}

/**
 * Build a tournament leaderboard from every published match result.
 * @param resultDocs array of { entries: [{entryId,name,placement,kills,points?,members?}] }
 * @returns sorted entries [{rank, entryId, name, points, kills, wins, matches, members}]
 */
function buildLeaderboard(resultDocs, tournament) {
  const scoring = scoringFor(tournament);
  const acc = new Map();
  for (const res of resultDocs) {
    for (const e of res.entries || []) {
      const row = acc.get(e.entryId) || {
        entryId: e.entryId, name: e.name || '', members: e.members || [],
        points: 0, kills: 0, wins: 0, matches: 0,
      };
      row.name = e.name || row.name;
      row.members = e.members && e.members.length ? e.members : row.members;
      row.points += entryPoints(e, scoring);
      row.kills += Number(e.kills) || 0;
      row.wins += Number(e.placement) === 1 ? 1 : 0;
      row.matches += 1;
      acc.set(e.entryId, row);
    }
  }
  return rankRows([...acc.values()]);
}

/** Sort (points, wins, kills, name) and assign dense-tie ranks (ties share a rank). */
function rankRows(rows) {
  rows.sort((a, b) => b.points - a.points || b.wins - a.wins || b.kills - a.kills || a.name.localeCompare(b.name));
  let prev = null;
  rows.forEach((r, i) => {
    const key = `${r.points}|${r.wins}|${r.kills}`;
    r.rank = prev && prev.key === key ? prev.rank : i + 1;
    prev = { key, rank: r.rank };
  });
  return rows;
}

/** Owner/admin manual point adjustments: { [entryId]: delta }. */
function applyAdjustments(rows, adjustments) {
  const adj = adjustments || {};
  for (const r of rows) {
    r.adjustment = Number(adj[r.entryId]) || 0;
    r.points += r.adjustment;
  }
  return rankRows(rows);
}

/** Per-uid totals from a leaderboard (team stats are credited to every member). */
function perPlayerTotals(rows) {
  const out = new Map();
  for (const r of rows) {
    for (const m of r.members || []) {
      const t = out.get(m.uid) || { points: 0, kills: 0, wins: 0, matches: 0, ign: m.ign || '' };
      t.points += r.points; t.kills += r.kills; t.wins += r.wins; t.matches += r.matches;
      out.set(m.uid, t);
    }
  }
  return out;
}

module.exports = { entryPoints, scoringFor, buildLeaderboard, rankRows, applyAdjustments, perPlayerTotals };
