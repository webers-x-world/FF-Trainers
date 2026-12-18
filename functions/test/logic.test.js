'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const perms = require('../lib/permissions');
const v = require('../lib/validators');
const { buildLeaderboard, applyAdjustments, entryPoints, perPlayerTotals } = require('../lib/scoring');

const googleToken = (email, extra = {}) => ({ email, email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...extra });

test('owner identity: only verified Google token matching OWNER_EMAIL (case-insensitive)', () => {
  assert.equal(perms.isOwnerIdentity(googleToken('Owner@Gmail.com'), 'owner@gmail.com'), true);
  assert.equal(perms.isOwnerIdentity(googleToken('other@gmail.com'), 'owner@gmail.com'), false);
  assert.equal(perms.isOwnerIdentity({ ...googleToken('owner@gmail.com'), email_verified: false }, 'owner@gmail.com'), false);
  assert.equal(perms.isOwnerIdentity({ email: 'owner@gmail.com', email_verified: true, firebase: { sign_in_provider: 'password' } }, 'owner@gmail.com'), false);
  assert.equal(perms.isOwnerIdentity(googleToken('owner@gmail.com'), ''), false);
  assert.equal(perms.isOwnerIdentity(null, 'owner@gmail.com'), false);
});

test('role permissions: only owner manages admins; admin cannot', () => {
  assert.equal(perms.hasPermission({ role: 'owner', active: true }, 'admins.manage'), true);
  assert.equal(perms.hasPermission({ role: 'admin', active: true }, 'admins.manage'), false);
  assert.equal(perms.hasPermission({ role: 'admin', active: true }, 'payments.settings'), false);
  assert.equal(perms.hasPermission({ role: 'moderator', active: true }, 'rooms.manage'), true);
  assert.equal(perms.hasPermission({ role: 'moderator', active: true }, 'tournaments.delete'), false);
  assert.equal(perms.hasPermission({ role: 'support', active: true }, 'results.publish'), false);
});

test('inactive / unknown roles get nothing', () => {
  assert.equal(perms.hasPermission({ role: 'owner', active: false }, 'tournaments.write'), false);
  assert.equal(perms.hasPermission({ role: 'hacker', active: true }, 'tournaments.write'), false);
  assert.equal(perms.hasPermission(null, 'tournaments.write'), false);
});

test('granting: owner only, and owner role is never grantable', () => {
  assert.equal(perms.canGrantRole({ role: 'owner', active: true }, 'admin'), true);
  assert.equal(perms.canGrantRole({ role: 'owner', active: true }, 'owner'), false);
  assert.equal(perms.canGrantRole({ role: 'admin', active: true }, 'moderator'), false);
  assert.equal(perms.canGrantRole({ role: 'admin', active: true }, 'admin'), false);
});

test('validators: Free Fire UID', () => {
  assert.equal(v.ffUid('1234567890'), '1234567890');
  assert.throws(() => v.ffUid('abc'), v.ValidationError);
  assert.throws(() => v.ffUid('1234567'), v.ValidationError);
  assert.throws(() => v.ffUid('1234567890123'), v.ValidationError);
});

test('validators: profile', () => {
  const p = v.profile({ fullName: ' Rahul Sharma ', ffUid: '123456789', ign: 'RS_Gamer', gameVersion: 'FF_MAX' });
  assert.equal(p.fullName, 'Rahul Sharma');
  assert.throws(() => v.profile({ fullName: 'R', ffUid: '123456789', ign: 'RS', gameVersion: 'FF' }), v.ValidationError);
  assert.throws(() => v.profile({ fullName: 'Rahul', ffUid: '123456789', ign: 'RS', gameVersion: 'PUBG' }), v.ValidationError);
});

test('validators: tournament derives game + teamSize from mode', () => {
  const base = { title: 'Sunday Squad Cup', gameVersion: 'BOTH', maxSlots: 12, startsAt: '2027-01-10T14:00:00Z', registrationClosesAt: '2027-01-10T12:00:00Z' };
  const t = v.tournament({ ...base, mode: 'cs4v4' });
  assert.equal(t.game, 'CS'); assert.equal(t.teamSize, 4); assert.equal(t.entryFee, 0);
  assert.equal(v.tournament({ ...base, mode: 'solo' }).game, 'BR');
  assert.throws(() => v.tournament({ ...base, mode: 'trio' }), v.ValidationError);
  assert.throws(() => v.tournament({ ...base, mode: 'duo', registrationClosesAt: '2027-01-11T00:00:00Z' }), /close before/);
  assert.throws(() => v.tournament({ ...base, mode: 'duo', bannerUrl: 'http://x.com/a.png' }), /https/);
  assert.throws(() => v.tournament({ ...base, mode: 'duo', entryFee: -5 }), v.ValidationError);
});

test('validators: result entries reject duplicates and bad placements', () => {
  assert.throws(() => v.resultEntries([{ entryId: 'a', placement: 1 }, { entryId: 'a', placement: 2 }]), /Duplicate/);
  assert.throws(() => v.resultEntries([{ entryId: 'a', placement: 0 }]), v.ValidationError);
  assert.throws(() => v.resultEntries([]), v.ValidationError);
  const ok = v.resultEntries([{ entryId: 'a', placement: 1, kills: 5 }]);
  assert.equal(ok[0].kills, 5);
});

const BR = { game: 'BR' };
test('scoring: BR default = placement points + 1 per kill', () => {
  assert.equal(entryPoints({ placement: 1, kills: 4 }, { placement: [12, 9], perKill: 1 }), 16);
  assert.equal(entryPoints({ placement: 5, kills: 3 }, { placement: [12, 9], perKill: 1 }), 3); // outside table
  assert.equal(entryPoints({ placement: 1, kills: 4, points: 99 }, { placement: [12], perKill: 1 }), 99); // override
});

test('leaderboard: aggregates matches, ranks, ties share rank', () => {
  const m1 = { entries: [
    { entryId: 'A', name: 'Alpha', placement: 1, kills: 5, members: [{ uid: 'u1', ign: 'a1' }] },
    { entryId: 'B', name: 'Beta', placement: 2, kills: 2, members: [{ uid: 'u2', ign: 'b1' }] },
  ] };
  const m2 = { entries: [
    { entryId: 'A', name: 'Alpha', placement: 2, kills: 1 },
    { entryId: 'B', name: 'Beta', placement: 1, kills: 5 },
  ] };
  const rows = buildLeaderboard([m1, m2], BR);
  const A = rows.find((r) => r.entryId === 'A'); const B = rows.find((r) => r.entryId === 'B');
  assert.equal(A.points, 17 + 10); assert.equal(B.points, 11 + 17);
  assert.equal(A.matches, 2); assert.equal(A.wins, 1);
  assert.equal(rows[0].entryId, 'B'); assert.equal(rows[0].rank, 1);
  assert.deepEqual(A.members, [{ uid: 'u1', ign: 'a1' }]); // keeps members from earlier match
});

test('leaderboard: exact ties share a rank; adjustments re-rank', () => {
  const m = { entries: [
    { entryId: 'A', name: 'A', placement: 1, kills: 0 }, { entryId: 'B', name: 'B', placement: 1, kills: 0 }, { entryId: 'C', name: 'C', placement: 3, kills: 0 },
  ] };
  const rows = buildLeaderboard([m], BR);
  assert.deepEqual(rows.map((r) => r.rank), [1, 1, 3]);
  const adj = applyAdjustments(rows, { A: -5 });
  assert.equal(adj.find((r) => r.entryId === 'A').points, 7);
  assert.equal(adj[0].entryId, 'B');
});

test('CS scoring defaults: win = 3 points', () => {
  const rows = buildLeaderboard([{ entries: [{ entryId: 'X', name: 'X', placement: 1, kills: 9 }, { entryId: 'Y', name: 'Y', placement: 2, kills: 7 }] }], { game: 'CS' });
  assert.equal(rows[0].entryId, 'X'); assert.equal(rows[0].points, 3); assert.equal(rows[1].points, 0);
});

test('per-player totals credit team stats to each member', () => {
  const rows = buildLeaderboard([{ entries: [{ entryId: 'T', name: 'T', placement: 1, kills: 3, members: [{ uid: 'p1', ign: 'one' }, { uid: 'p2', ign: 'two' }] }] }], BR);
  const t = perPlayerTotals(rows);
  assert.equal(t.get('p1').points, 15); assert.equal(t.get('p2').wins, 1);
});
