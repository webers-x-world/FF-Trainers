'use strict';
// Runs the REAL handler code against a stubbed firebase-admin/functions (see test/stubs). Verifies the authorization layer.
process.env.OWNER_EMAIL = 'owner@gmail.com';
process.env.NODE_PATH = require('path').join(__dirname, 'stubs/node_modules');
require('module').Module._initPaths();
const test = require('node:test'); const assert = require('node:assert/strict');
const fns = require('../index.js'); const admin = require('firebase-admin');
const tok = (email, extra = {}) => ({ uid: 'uid-' + email, token: { email, email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...extra } });
const deny = async (p) => assert.rejects(p, (e) => e.code === 'permission-denied' || e.code === 'unauthenticated');
const T = { title: 'Cup', mode: 'solo', gameVersion: 'BOTH', maxSlots: 10, startsAt: '2027-02-01T10:00:00Z', registrationClosesAt: '2027-02-01T08:00:00Z' };
const setAdmin = (uid, d) => admin.__data.set(`admins/${uid}`, d);

test('every exported function exists (backend contract)', () => {
  const need = ['syncAccess', 'upsertProfile', 'createTeam', 'joinTeam', 'leaveTeam', 'registerForTournament', 'cancelRegistration', 'createSupportTicket',
    'createPaymentOrder', 'verifyPayment', 'razorpayWebhook', 'expirePendingPayments', 'listAdmins', 'inviteAdmin', 'setAdminRole', 'removeAdmin', 'setUserBan',
    'saveTournament', 'setTournamentStatus', 'deleteTournament', 'saveMatch', 'deleteMatch', 'setRoomCredentials', 'hideRoomCredentials', 'reviewRegistration',
    'publishResults', 'deleteResults', 'adjustLeaderboard', 'recomputeLeaderboard', 'sendAnnouncement', 'deleteAnnouncement', 'updateSettings', 'replySupportTicket', 'markPaymentRefunded'];
  need.forEach((n) => assert.equal(typeof fns[n], 'function', n));
});

test('unauthenticated and non-Google callers are rejected everywhere', async () => {
  await deny(fns.saveTournament({ data: T }));
  await deny(fns.saveTournament({ auth: { uid: 'x', token: { email: 'a@b.com', email_verified: true, firebase: { sign_in_provider: 'password' } } }, data: T }));
});

test('a normal Google user (no admin doc) cannot call ANY Controller function', async () => {
  const req = { auth: tok('player@gmail.com'), data: { ...T, tournamentId: 't', matchId: 'm', uid: 'u', email: 'x@y.com', role: 'admin', title: 'T', body: 'B', decision: 'approved', entryId: 'e', roomId: '1', password: '2', ticketId: 't', reply: 'r', orderId: 'o', adjustments: {}, entries: [] } };
  const controller = ['listAdmins', 'inviteAdmin', 'setAdminRole', 'removeAdmin', 'setUserBan', 'saveTournament', 'setTournamentStatus', 'deleteTournament', 'saveMatch', 'deleteMatch', 'setRoomCredentials',
    'hideRoomCredentials', 'reviewRegistration', 'publishResults', 'deleteResults', 'adjustLeaderboard', 'recomputeLeaderboard', 'sendAnnouncement', 'deleteAnnouncement', 'updateSettings', 'replySupportTicket', 'markPaymentRefunded'];
  for (const n of controller) await deny(fns[n](req));
});

test('owner (verified Google email == OWNER_EMAIL) can act; role is created server-side', async () => {
  const r = await fns.saveTournament({ auth: tok('Owner@Gmail.com'), data: T });
  assert.ok(r.tournamentId);
});

test('look-alike owner emails and unverified owner email are rejected', async () => {
  await deny(fns.saveTournament({ auth: tok('owner@gmail.com.evil.com'), data: T }));
  await deny(fns.saveTournament({ auth: tok('0wner@gmail.com'), data: T }));
  await deny(fns.saveTournament({ auth: { uid: 'o', token: { email: 'owner@gmail.com', email_verified: false, firebase: { sign_in_provider: 'google.com' } } }, data: T }));
});

test('admin role: can manage tournaments but CANNOT manage admins, settings or bans', async () => {
  setAdmin('uid-a@gmail.com', { email: 'a@gmail.com', role: 'admin', active: true });
  assert.ok((await fns.saveTournament({ auth: tok('a@gmail.com'), data: T })).tournamentId);
  await deny(fns.inviteAdmin({ auth: tok('a@gmail.com'), data: { email: 'x@y.com', role: 'admin' } }));
  await deny(fns.setAdminRole({ auth: tok('a@gmail.com'), data: { uid: 'uid-a@gmail.com', role: 'owner' } }));
  await deny(fns.updateSettings({ auth: tok('a@gmail.com'), data: { paymentsEnabled: true } }));
  await deny(fns.setUserBan({ auth: tok('a@gmail.com'), data: { uid: 'u', banned: true } }));
});

test('moderator/support are limited to their permissions', async () => {
  setAdmin('uid-m@gmail.com', { email: 'm@gmail.com', role: 'moderator', active: true });
  setAdmin('uid-s@gmail.com', { email: 's@gmail.com', role: 'support', active: true });
  await deny(fns.saveTournament({ auth: tok('m@gmail.com'), data: T }));
  await deny(fns.deleteTournament({ auth: tok('m@gmail.com'), data: { tournamentId: 't' } }));
  await deny(fns.saveMatch({ auth: tok('s@gmail.com'), data: { tournamentId: 't', name: 'M', order: 1, scheduledAt: '2027-02-01T10:00:00Z' } }));
  await deny(fns.setRoomCredentials({ auth: tok('s@gmail.com'), data: { matchId: 'm', roomId: '1', password: '2' } }));
});

test('inactive admin, email-mismatched admin doc, and a forged stored "owner" doc are all denied', async () => {
  setAdmin('uid-i@gmail.com', { email: 'i@gmail.com', role: 'admin', active: false });
  await deny(fns.saveTournament({ auth: tok('i@gmail.com'), data: T }));
  setAdmin('uid-e@gmail.com', { email: 'someone-else@gmail.com', role: 'admin', active: true }); // doc belongs to another email
  await deny(fns.saveTournament({ auth: tok('e@gmail.com'), data: T }));
  setAdmin('uid-f@gmail.com', { email: 'f@gmail.com', role: 'owner', active: true });            // role "owner" written into the DB for a non-owner email
  await deny(fns.saveTournament({ auth: tok('f@gmail.com'), data: T }));
});

test('owner can invite roles but never "owner"; invalid roles rejected', async () => {
  const o = tok('owner@gmail.com');
  assert.deepEqual(await fns.inviteAdmin({ auth: o, data: { email: 'new@gmail.com', role: 'moderator' } }), { ok: true });
  await deny(fns.inviteAdmin({ auth: o, data: { email: 'new2@gmail.com', role: 'owner' } }));
  await deny(fns.inviteAdmin({ auth: o, data: { email: 'new2@gmail.com', role: 'superuser' } }));
});

test('syncAccess never grants admin to a normal player, even if they send a role', async () => {
  const r = await fns.syncAccess({ auth: tok('player2@gmail.com', { name: 'P' }), data: { role: 'owner', isAdmin: true } });
  assert.equal(r.role, null);
  assert.equal(admin.__data.get('admins/uid-player2@gmail.com'), undefined);
});

test('syncAccess: owner gets owner; invited email gets exactly the invited role', async () => {
  assert.equal((await fns.syncAccess({ auth: tok('owner@gmail.com'), data: {} })).role, 'owner');
  const inv = await fns.syncAccess({ auth: tok('new@gmail.com', { name: 'N' }), data: {} });
  assert.equal(inv.role, 'moderator');
  assert.equal(admin.__data.get('adminInvites/new@gmail.com'), undefined); // invite consumed
});
