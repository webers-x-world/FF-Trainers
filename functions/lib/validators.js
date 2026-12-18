'use strict';
const {
  MODES, TOURNAMENT_GAME_VERSIONS, GAME_VERSIONS, TOURNAMENT_STATUS, MATCH_STATUS,
} = require('./constants');

class ValidationError extends Error {
  constructor(msg) { super(msg); this.name = 'ValidationError'; }
}
const fail = (m) => { throw new ValidationError(m); };

function str(v, name, { min = 1, max = 200, optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return '';
    fail(`${name} is required`);
  }
  if (typeof v !== 'string') fail(`${name} must be text`);
  const s = v.trim();
  if (s.length < min) fail(`${name} is too short`);
  if (s.length > max) fail(`${name} is too long (max ${max})`);
  return s;
}

function int(v, name, { min = 0, max = 1e9, optional = false, def } = {}) {
  if ((v === undefined || v === null || v === '') && (optional || def !== undefined)) return def;
  const n = Number(v);
  if (!Number.isInteger(n)) fail(`${name} must be a whole number`);
  if (n < min || n > max) fail(`${name} must be between ${min} and ${max}`);
  return n;
}

function oneOf(v, list, name) {
  if (!list.includes(v)) fail(`${name} must be one of: ${list.join(', ')}`);
  return v;
}

function date(v, name, { optional = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    fail(`${name} is required`);
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) fail(`${name} is not a valid date`);
  return d;
}

/** Free Fire UID: numeric, 8-12 digits. */
function ffUid(v) {
  const s = str(v, 'Free Fire UID', { min: 8, max: 12 });
  if (!/^\d{8,12}$/.test(s)) fail('Free Fire UID must be 8 to 12 digits');
  return s;
}

function profile(input) {
  return {
    fullName: str(input.fullName, 'Full name', { min: 2, max: 80 }),
    ffUid: ffUid(input.ffUid),
    ign: str(input.ign, 'In-game name', { min: 2, max: 40 }),
    gameVersion: oneOf(input.gameVersion, GAME_VERSIONS, 'Game version'),
  };
}

function tournament(input, { partial = false } = {}) {
  const out = {};
  const has = (k) => input[k] !== undefined;
  if (!partial || has('title')) out.title = str(input.title, 'Title', { min: 3, max: 100 });
  if (!partial || has('mode')) {
    out.mode = oneOf(input.mode, Object.keys(MODES), 'Mode');
    out.game = MODES[out.mode].game;
    out.teamSize = MODES[out.mode].teamSize;
  }
  if (!partial || has('gameVersion')) out.gameVersion = oneOf(input.gameVersion, TOURNAMENT_GAME_VERSIONS, 'Game version');
  if (!partial || has('maxSlots')) out.maxSlots = int(input.maxSlots, 'Max slots', { min: 2, max: 1000 });
  if (!partial || has('startsAt')) out.startsAt = date(input.startsAt, 'Start time');
  if (!partial || has('registrationClosesAt')) out.registrationClosesAt = date(input.registrationClosesAt, 'Registration close time');
  if (!partial || has('entryFee')) out.entryFee = int(input.entryFee, 'Entry fee (INR)', { min: 0, max: 100000, def: 0 });
  if (!partial || has('prizePool')) out.prizePool = int(input.prizePool, 'Prize pool (INR)', { min: 0, max: 10000000, def: 0 });
  if (has('prizeDescription')) out.prizeDescription = str(input.prizeDescription, 'Prize description', { max: 500, optional: true });
  if (has('description')) out.description = str(input.description, 'Description', { max: 4000, optional: true });
  if (has('rules')) out.rules = str(input.rules, 'Rules', { max: 8000, optional: true });
  if (has('map')) out.map = str(input.map, 'Map', { max: 60, optional: true });
  if (has('bannerUrl')) {
    const u = str(input.bannerUrl, 'Banner URL', { max: 500, optional: true });
    if (u && !/^https:\/\//.test(u)) fail('Banner URL must start with https://');
    out.bannerUrl = u;
  }
  if (has('autoApprove')) out.autoApprove = input.autoApprove === true;
  if (has('status')) out.status = oneOf(input.status, TOURNAMENT_STATUS, 'Status');
  if (has('scoring')) out.scoring = scoring(input.scoring);
  if (out.startsAt && out.registrationClosesAt && out.registrationClosesAt > out.startsAt) {
    fail('Registration must close before the tournament starts');
  }
  return out;
}

function scoring(s) {
  if (!s || typeof s !== 'object') fail('Scoring must be an object');
  const placement = Array.isArray(s.placement) ? s.placement.map((n) => int(n, 'Placement points', { min: 0, max: 1000 })) : fail('Scoring placement must be a list');
  if (placement.length > 60) fail('Too many placement entries');
  return { placement, perKill: int(s.perKill, 'Points per kill', { min: 0, max: 100, def: 0 }) };
}

function match(input, { partial = false } = {}) {
  const out = {};
  const has = (k) => input[k] !== undefined;
  if (!partial || has('name')) out.name = str(input.name, 'Match name', { min: 1, max: 80 });
  if (!partial || has('order')) out.order = int(input.order, 'Order', { min: 1, max: 500 });
  if (!partial || has('scheduledAt')) out.scheduledAt = date(input.scheduledAt, 'Scheduled time');
  if (has('map')) out.map = str(input.map, 'Map', { max: 60, optional: true });
  if (has('status')) out.status = oneOf(input.status, MATCH_STATUS, 'Match status');
  return out;
}

function resultEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) fail('Results need at least one entry');
  if (entries.length > 300) fail('Too many result entries');
  const seen = new Set();
  return entries.map((e) => {
    const entryId = str(e.entryId, 'entryId', { max: 80 });
    if (seen.has(entryId)) fail(`Duplicate entry ${entryId}`);
    seen.add(entryId);
    const row = {
      entryId,
      placement: int(e.placement, 'Placement', { min: 1, max: 500 }),
      kills: int(e.kills, 'Kills', { min: 0, max: 200, def: 0 }),
    };
    if (e.points !== undefined && e.points !== null && e.points !== '') {
      row.points = int(e.points, 'Points', { min: -1000, max: 100000 });
    }
    return row;
  });
}

module.exports = {
  ValidationError, str, int, oneOf, date, ffUid, profile, tournament, scoring, match, resultEntries,
};
