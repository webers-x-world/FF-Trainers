'use strict';
// Controller APIs. Every callable re-checks permission server-side via getActor().
const {
  db, admin, FieldValue, HttpsError, callable, getActor, audit, notify, deleteQuery, toTs, perms,
} = require('./core');
const v = require('./validators');
const { buildLeaderboard, applyAdjustments, perPlayerTotals, entryPoints, scoringFor } = require('./scoring');

const id = (x, name) => v.str(x, name, { max: 100 });
const ACTIVE = ['pending_payment', 'pending', 'approved'];

async function getTournament(tid) {
  const s = await db.doc(`tournaments/${tid}`).get();
  if (!s.exists) throw new HttpsError('not-found', 'Tournament not found');
  return { ref: s.ref, t: s.data() };
}

/** Paid tournaments may only be live on the site while the owner has enabled paid entries. */
async function assertPaidAllowed(entryFee, status, published) {
  if (!(entryFee > 0) || published !== true || status !== 'registration_open') return;
  const s = await db.doc('settings/public').get();
  if (!s.exists || s.data().paymentsEnabled !== true) {
    throw new HttpsError('failed-precondition', 'Enable paid tournaments in settings before opening a paid tournament');
  }
}

async function tournamentMembers(tid, statuses = ACTIVE) {
  const regs = await db.collection('registrations').where('tournamentId', '==', tid).get();
  return [...new Set(regs.docs.filter((d) => statuses.includes(d.data().status)).map((d) => d.data().uid))];
}

// ───────────────────────── Admin access management (owner only) ─────────────────────────

exports.listAdmins = callable({}, async (req) => {
  await getActor(req, 'admins.manage');
  const [admins, invites] = await Promise.all([db.collection('admins').get(), db.collection('adminInvites').get()]);
  return {
    admins: admins.docs.map((d) => ({ uid: d.id, email: d.data().email, role: d.data().role, active: d.data().active })),
    invites: invites.docs.map((d) => ({ email: d.id, role: d.data().role })),
  };
});

/** Owner invites an email. The person gets the role the first time they sign in with that Google account. */
exports.inviteAdmin = callable({}, async (req) => {
  const actor = await getActor(req, 'admins.manage');
  const email = perms.normalizeEmail(req.data?.email);
  const role = req.data?.role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError('invalid-argument', 'Enter a valid email');
  if (!perms.canGrantRole({ role: actor.role, active: true }, role)) throw new HttpsError('permission-denied', 'Only the owner can grant admin access, and the owner role cannot be granted');
  await db.doc(`adminInvites/${email}`).set({ role, grantedBy: actor.uid, createdAt: FieldValue.serverTimestamp() });
  // If this person has already signed in, apply immediately.
  try {
    const user = await admin.auth().getUserByEmail(email);
    await db.doc(`admins/${user.uid}`).set({ email, role, active: true, grantedBy: actor.uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    await admin.auth().setCustomUserClaims(user.uid, { role });
    await db.doc(`adminInvites/${email}`).delete();
  } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  await audit(actor, 'admin.invite', { email }, { role });
  return { ok: true };
});

exports.setAdminRole = callable({}, async (req) => {
  const actor = await getActor(req, 'admins.manage');
  const uid = id(req.data?.uid, 'uid');
  const role = req.data?.role;
  if (!perms.canGrantRole({ role: actor.role, active: true }, role)) throw new HttpsError('permission-denied', 'Invalid role');
  const ref = db.doc(`admins/${uid}`);
  const snap = await ref.get();
  if (!snap.exists || snap.data().role === 'owner') throw new HttpsError('failed-precondition', 'Cannot change this account');
  await ref.update({ role, active: true, updatedAt: FieldValue.serverTimestamp() });
  await admin.auth().setCustomUserClaims(uid, { role });
  await audit(actor, 'admin.setRole', { uid, email: snap.data().email }, { role });
  return { ok: true };
});

exports.removeAdmin = callable({}, async (req) => {
  const actor = await getActor(req, 'admins.manage');
  const uid = req.data?.uid ? id(req.data.uid, 'uid') : null;
  const email = req.data?.email ? perms.normalizeEmail(req.data.email) : null;
  if (uid) {
    const ref = db.doc(`admins/${uid}`);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError('not-found', 'Admin not found');
    if (snap.data().role === 'owner') throw new HttpsError('failed-precondition', 'The owner cannot be removed');
    await ref.delete();
    await admin.auth().setCustomUserClaims(uid, {});
    await audit(actor, 'admin.remove', { uid, email: snap.data().email });
  } else if (email) {
    await db.doc(`adminInvites/${email}`).delete();
    await audit(actor, 'admin.revokeInvite', { email });
  } else throw new HttpsError('invalid-argument', 'uid or email required');
  return { ok: true };
});

// ───────────────────────── Tournaments ─────────────────────────

/** Create (no tournamentId) or update. `published` controls visibility on the player site. */
exports.saveTournament = callable({}, async (req) => {
  const actor = await getActor(req, 'tournaments.write');
  const data = req.data || {};
  const tid = data.tournamentId ? id(data.tournamentId, 'tournamentId') : null;
  const fields = v.tournament(data, { partial: !!tid });
  const patch = { ...fields };
  if (patch.startsAt) patch.startsAt = toTs(patch.startsAt);
  if (patch.registrationClosesAt) patch.registrationClosesAt = toTs(patch.registrationClosesAt);
  if (data.published !== undefined) patch.published = data.published === true;

  if (!tid) {
    await assertPaidAllowed(patch.entryFee, patch.status || 'draft', patch.published === true);
    const ref = db.collection('tournaments').doc();
    await ref.set({
      status: 'draft', published: false, autoApprove: false, filledSlots: 0, slotCounter: 0,
      description: '', rules: '', map: '', bannerUrl: '', prizeDescription: '',
      ...patch, createdBy: actor.uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    await audit(actor, 'tournament.create', { tournamentId: ref.id }, { title: fields.title });
    return { tournamentId: ref.id };
  }

  const { ref, t } = await getTournament(tid);
  if (fields.maxSlots !== undefined && fields.maxSlots < (t.filledSlots || 0)) throw new HttpsError('failed-precondition', 'Max slots cannot be lower than the slots already filled');
  if ((fields.mode && fields.mode !== t.mode) || (fields.entryFee !== undefined && fields.entryFee !== t.entryFee)) {
    if ((t.filledSlots || 0) > 0) throw new HttpsError('failed-precondition', 'Mode and entry fee cannot change after players have registered');
  }
  const startsAt = patch.startsAt || t.startsAt; const closes = patch.registrationClosesAt || t.registrationClosesAt;
  if (startsAt && closes && closes.toMillis() > startsAt.toMillis()) throw new HttpsError('invalid-argument', 'Registration must close before the tournament starts');
  await assertPaidAllowed(patch.entryFee ?? t.entryFee, patch.status ?? t.status, patch.published ?? t.published);
  await ref.update({ ...patch, updatedAt: FieldValue.serverTimestamp() });
  await audit(actor, 'tournament.update', { tournamentId: tid }, { fields: Object.keys(patch) });
  return { tournamentId: tid };
});

exports.setTournamentStatus = callable({}, async (req) => {
  const actor = await getActor(req, 'tournaments.write');
  const tid = id(req.data?.tournamentId, 'tournamentId');
  const status = v.oneOf(req.data?.status, require('./constants').TOURNAMENT_STATUS, 'Status');
  const { ref, t } = await getTournament(tid);
  const patch = { status, updatedAt: FieldValue.serverTimestamp() };
  if (req.data?.published !== undefined) patch.published = req.data.published === true;
  await assertPaidAllowed(t.entryFee, status, patch.published ?? t.published);
  await ref.update(patch);
  await audit(actor, 'tournament.status', { tournamentId: tid }, { status, published: patch.published ?? t.published });
  if (status === 'cancelled') {
    await notify(await tournamentMembers(tid), { title: t.title, body: 'This tournament has been cancelled.', type: 'tournament', link: `#/tournament/${tid}` });
  }
  return { ok: true };
});

exports.deleteTournament = callable({}, async (req) => {
  const actor = await getActor(req, 'tournaments.delete');
  const tid = id(req.data?.tournamentId, 'tournamentId');
  const { ref, t } = await getTournament(tid);
  const paid = await db.collection('payments').where('tournamentId', '==', tid).where('status', '==', 'paid').limit(1).get();
  if (!paid.empty) throw new HttpsError('failed-precondition', 'This tournament has paid entries. Cancel it instead of deleting so the payment history is kept.');
  for (const col of ['matches', 'registrations', 'teams', 'teamMembers', 'matchRooms', 'matchResults']) {
    await deleteQuery(db.collection(col).where('tournamentId', '==', tid));
  }
  await db.doc(`leaderboards/${tid}`).delete();
  await ref.delete();
  await rebuildGlobalLeaderboard();
  await audit(actor, 'tournament.delete', { tournamentId: tid }, { title: t.title });
  return { ok: true };
});

// ───────────────────────── Matches & rooms ─────────────────────────

exports.saveMatch = callable({}, async (req) => {
  const actor = await getActor(req, 'matches.write');
  const tid = id(req.data?.tournamentId, 'tournamentId');
  const mid = req.data?.matchId ? id(req.data.matchId, 'matchId') : null;
  await getTournament(tid);
  const fields = v.match(req.data || {}, { partial: !!mid });
  if (fields.scheduledAt) fields.scheduledAt = toTs(fields.scheduledAt);
  if (!mid) {
    const ref = db.collection('matches').doc();
    await ref.set({ tournamentId: tid, status: 'scheduled', map: '', ...fields, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    await audit(actor, 'match.create', { tournamentId: tid, matchId: ref.id }, { name: fields.name });
    return { matchId: ref.id };
  }
  const ref = db.doc(`matches/${mid}`);
  const s = await ref.get();
  if (!s.exists || s.data().tournamentId !== tid) throw new HttpsError('not-found', 'Match not found');
  await ref.update({ ...fields, updatedAt: FieldValue.serverTimestamp() });
  await audit(actor, 'match.update', { tournamentId: tid, matchId: mid }, { fields: Object.keys(fields) });
  if (fields.scheduledAt && s.data().scheduledAt?.toMillis() !== fields.scheduledAt.toMillis()) {
    await notify(await tournamentMembers(tid, ['approved']), { title: 'Schedule updated', body: `${s.data().name} has a new start time.`, type: 'schedule', link: `#/tournament/${tid}` });
  }
  return { matchId: mid };
});

exports.deleteMatch = callable({}, async (req) => {
  const actor = await getActor(req, 'matches.write');
  const mid = id(req.data?.matchId, 'matchId');
  const ref = db.doc(`matches/${mid}`);
  const s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Match not found');
  const tid = s.data().tournamentId;
  await Promise.all([ref.delete(), db.doc(`matchRooms/${mid}`).delete(), db.doc(`matchResults/${mid}`).delete()]);
  await rebuildLeaderboard(tid);
  await audit(actor, 'match.delete', { tournamentId: tid, matchId: mid }, { name: s.data().name });
  return { ok: true };
});

/** Set room credentials. `release: true` makes them visible to APPROVED players only (enforced in Firestore rules). */
exports.setRoomCredentials = callable({}, async (req) => {
  const actor = await getActor(req, 'rooms.manage');
  const mid = id(req.data?.matchId, 'matchId');
  const roomId = v.str(req.data?.roomId, 'Room ID', { max: 40 });
  const password = v.str(req.data?.password, 'Password', { max: 40 });
  const release = req.data?.release === true;
  const mSnap = await db.doc(`matches/${mid}`).get();
  if (!mSnap.exists) throw new HttpsError('not-found', 'Match not found');
  const m = mSnap.data();
  const ref = db.doc(`matchRooms/${mid}`);
  const prev = await ref.get();
  const wasReleased = prev.exists && prev.data().released === true;
  await ref.set({
    tournamentId: m.tournamentId, matchId: mid, roomId, password, released: release,
    ...(release && !wasReleased ? { releasedAt: FieldValue.serverTimestamp() } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await audit(actor, release ? 'room.release' : 'room.set', { tournamentId: m.tournamentId, matchId: mid }, { released: release }); // credentials intentionally NOT logged
  if (release && !wasReleased) {
    const t = (await db.doc(`tournaments/${m.tournamentId}`).get()).data();
    await notify(await tournamentMembers(m.tournamentId, ['approved']), { title: `Room released: ${m.name}`, body: `Room ID and password for ${t?.title || 'your match'} are now available.`, type: 'room', link: `#/tournament/${m.tournamentId}` });
  }
  return { ok: true };
});

exports.hideRoomCredentials = callable({}, async (req) => {
  const actor = await getActor(req, 'rooms.manage');
  const mid = id(req.data?.matchId, 'matchId');
  const ref = db.doc(`matchRooms/${mid}`);
  const s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'No room set for this match');
  await ref.update({ released: false, updatedAt: FieldValue.serverTimestamp() });
  await audit(actor, 'room.hide', { tournamentId: s.data().tournamentId, matchId: mid });
  return { ok: true };
});

// ───────────────────────── Registrations ─────────────────────────

/** Approve / reject a whole entry (solo player or full team) at once. */
exports.reviewRegistration = callable({}, async (req) => {
  const actor = await getActor(req, 'registrations.review');
  const tid = id(req.data?.tournamentId, 'tournamentId');
  const entryId = id(req.data?.entryId, 'entryId');
  const decision = v.oneOf(req.data?.decision, ['approved', 'rejected'], 'Decision');
  const note = v.str(req.data?.note, 'Note', { max: 300, optional: true });

  const { t } = await getTournament(tid);
  const memberUids = [];
  await db.runTransaction(async (tx) => {
    const regs = await tx.get(db.collection('registrations').where('tournamentId', '==', tid).where('entryId', '==', entryId));
    const live = regs.docs.filter((d) => ['pending', 'approved'].includes(d.data().status));
    if (!live.length) throw new HttpsError('failed-precondition', 'Nothing to review (unpaid, cancelled or missing)');
    live.forEach((d) => {
      tx.update(d.ref, { status: decision, reviewNote: note, reviewedBy: actor.uid, reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      memberUids.push(d.data().uid);
    });
    if (decision === 'rejected') {
      tx.update(db.doc(`tournaments/${tid}`), { filledSlots: FieldValue.increment(-1) });
      const teamId = live[0].data().teamId;
      if (teamId) tx.update(db.doc(`teams/${teamId}`), { registered: false });
    }
  });
  await audit(actor, `registration.${decision}`, { tournamentId: tid, entryId }, { note });
  await notify(memberUids, {
    title: t.title, type: 'registration', link: `#/tournament/${tid}`,
    body: decision === 'approved' ? 'Your registration has been approved. See you in the lobby!' : `Your registration was rejected.${note ? ` Reason: ${note}` : ''}`,
  });
  return { ok: true };
});

// ───────────────────────── Results & leaderboards ─────────────────────────

/** Publish (or overwrite) results for one match. Entry names/members are resolved server-side from registrations. */
exports.publishResults = callable({}, async (req) => {
  const actor = await getActor(req, 'results.publish');
  const mid = id(req.data?.matchId, 'matchId');
  const entries = v.resultEntries(req.data?.entries);
  const mSnap = await db.doc(`matches/${mid}`).get();
  if (!mSnap.exists) throw new HttpsError('not-found', 'Match not found');
  const m = mSnap.data(); const tid = m.tournamentId;

  const regs = await db.collection('registrations').where('tournamentId', '==', tid).get();
  const byEntry = new Map();
  regs.docs.filter((d) => d.data().status === 'approved').forEach((d) => {
    const r = d.data();
    const e = byEntry.get(r.entryId) || { name: r.teamName || r.ign, members: [] };
    e.members.push({ uid: r.uid, ign: r.ign });
    byEntry.set(r.entryId, e);
  });
  const scoring = scoringFor((await db.doc(`tournaments/${tid}`).get()).data() || {});
  const resolved = entries.map((e) => {
    const info = byEntry.get(e.entryId);
    if (!info) throw new HttpsError('invalid-argument', `Entry ${e.entryId} is not an approved participant of this tournament`);
    // `autoPoints` is display-only; the leaderboard recomputes from the CURRENT scoring unless an explicit `points` override exists.
    return { ...e, name: info.name, members: info.members, autoPoints: entryPoints({ placement: e.placement, kills: e.kills }, scoring) };
  }).sort((a, b) => a.placement - b.placement);

  await db.doc(`matchResults/${mid}`).set({
    tournamentId: tid, matchId: mid, matchName: m.name, entries: resolved, publishedBy: actor.uid, publishedAt: FieldValue.serverTimestamp(),
  });
  await db.doc(`matches/${mid}`).update({ status: 'completed', updatedAt: FieldValue.serverTimestamp() });
  await rebuildLeaderboard(tid);
  await audit(actor, 'results.publish', { tournamentId: tid, matchId: mid }, { entries: resolved.length });
  const t = (await db.doc(`tournaments/${tid}`).get()).data();
  await notify(await tournamentMembers(tid, ['approved']), { title: `Results: ${m.name}`, body: `Results for ${t?.title || 'the tournament'} are out.`, type: 'result', link: `#/results/${tid}` });
  return { ok: true };
});

exports.deleteResults = callable({}, async (req) => {
  const actor = await getActor(req, 'results.publish');
  const mid = id(req.data?.matchId, 'matchId');
  const s = await db.doc(`matchResults/${mid}`).get();
  if (!s.exists) throw new HttpsError('not-found', 'No results for this match');
  const tid = s.data().tournamentId;
  await s.ref.delete();
  await rebuildLeaderboard(tid);
  await audit(actor, 'results.delete', { tournamentId: tid, matchId: mid });
  return { ok: true };
});

/** Manual point adjustments (penalties/bonuses) per entry: { [entryId]: delta }. */
exports.adjustLeaderboard = callable({}, async (req) => {
  const actor = await getActor(req, 'leaderboards.manage');
  const tid = id(req.data?.tournamentId, 'tournamentId');
  await getTournament(tid);
  const raw = req.data?.adjustments;
  if (!raw || typeof raw !== 'object') throw new HttpsError('invalid-argument', 'adjustments must be an object');
  const adjustments = {};
  for (const [k, val] of Object.entries(raw)) adjustments[k] = v.int(val, 'Adjustment', { min: -10000, max: 10000, def: 0 });
  await db.doc(`leaderboards/${tid}`).set({ adjustments }, { merge: true });
  await rebuildLeaderboard(tid);
  await audit(actor, 'leaderboard.adjust', { tournamentId: tid }, { adjustments });
  return { ok: true };
});

exports.recomputeLeaderboard = callable({}, async (req) => {
  const actor = await getActor(req, 'leaderboards.manage');
  const tid = id(req.data?.tournamentId, 'tournamentId');
  await getTournament(tid);
  await rebuildLeaderboard(tid);
  await audit(actor, 'leaderboard.recompute', { tournamentId: tid });
  return { ok: true };
});

async function rebuildLeaderboard(tid) {
  const tSnap = await db.doc(`tournaments/${tid}`).get();
  if (!tSnap.exists) return;
  const lbRef = db.doc(`leaderboards/${tid}`);
  const [results, lb] = await Promise.all([db.collection('matchResults').where('tournamentId', '==', tid).get(), lbRef.get()]);
  let rows = buildLeaderboard(results.docs.map((d) => d.data()), tSnap.data());
  rows = applyAdjustments(rows, lb.exists ? lb.data().adjustments : {});
  await lbRef.set({
    tournamentId: tid, tournamentTitle: tSnap.data().title, game: tSnap.data().game, mode: tSnap.data().mode,
    rows: rows.map(({ rank, entryId, name, members, points, kills, wins, matches, adjustment }) => ({ rank, entryId, name, members, points, kills, wins, matches, adjustment })),
    matchesPlayed: results.size, updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await rebuildGlobalLeaderboard();
}

/** Global player leaderboard: sums every tournament leaderboard. Fine at this scale; move to a trigger if it grows. */
async function rebuildGlobalLeaderboard() {
  const snaps = await db.collection('leaderboards').get();
  const totals = new Map();
  for (const d of snaps.docs) {
    for (const [uid, t] of perPlayerTotals(d.data().rows || [])) {
      const cur = totals.get(uid) || { points: 0, kills: 0, wins: 0, matches: 0, ign: t.ign, tournaments: 0 };
      cur.points += t.points; cur.kills += t.kills; cur.wins += t.wins; cur.matches += t.matches; cur.tournaments += 1; cur.ign = t.ign || cur.ign;
      totals.set(uid, cur);
    }
  }
  const rows = [...totals.entries()].map(([uid, t]) => ({ uid, ...t }))
    .sort((a, b) => b.points - a.points || b.wins - a.wins || b.kills - a.kills).slice(0, 100)
    .map((r, i) => ({ ...r, rank: i + 1 }));
  await db.doc('globalLeaderboard/current').set({ rows, updatedAt: FieldValue.serverTimestamp() });
}

// ───────────────────────── Announcements, settings, support, payments ─────────────────────────

exports.sendAnnouncement = callable({}, async (req) => {
  const actor = await getActor(req, 'announcements.send');
  const title = v.str(req.data?.title, 'Title', { min: 3, max: 120 });
  const body = v.str(req.data?.body, 'Message', { min: 3, max: 2000 });
  const tid = req.data?.tournamentId ? id(req.data.tournamentId, 'tournamentId') : null;
  const pinned = req.data?.pinned === true;
  const ref = await db.collection('announcements').add({
    title, body, tournamentId: tid, pinned, createdBy: actor.uid, createdAt: FieldValue.serverTimestamp(),
  });
  if (tid) await notify(await tournamentMembers(tid), { title, body, type: 'announcement', link: `#/tournament/${tid}` });
  await audit(actor, 'announcement.send', { announcementId: ref.id, tournamentId: tid }, { title });
  return { announcementId: ref.id };
});

exports.deleteAnnouncement = callable({}, async (req) => {
  const actor = await getActor(req, 'announcements.send');
  const aid = id(req.data?.announcementId, 'announcementId');
  await db.doc(`announcements/${aid}`).delete();
  await audit(actor, 'announcement.delete', { announcementId: aid });
  return { ok: true };
});

/** Owner-only: enable/disable paid tournaments, support contacts. */
exports.updateSettings = callable({}, async (req) => {
  const actor = await getActor(req, 'payments.settings');
  const d = req.data || {}; const patch = {};
  if (d.paymentsEnabled !== undefined) patch.paymentsEnabled = d.paymentsEnabled === true;
  if (d.supportEmail !== undefined) patch.supportEmail = v.str(d.supportEmail, 'Support email', { max: 120, optional: true });
  if (d.whatsappUrl !== undefined) {
    const u = v.str(d.whatsappUrl, 'WhatsApp link', { max: 300, optional: true });
    if (u && !/^https:\/\//.test(u)) throw new HttpsError('invalid-argument', 'Link must start with https://');
    patch.whatsappUrl = u;
  }
  if (d.instagramUrl !== undefined) {
    const u = v.str(d.instagramUrl, 'Instagram link', { max: 300, optional: true });
    if (u && !/^https:\/\//.test(u)) throw new HttpsError('invalid-argument', 'Link must start with https://');
    patch.instagramUrl = u;
  }
  if (!Object.keys(patch).length) throw new HttpsError('invalid-argument', 'Nothing to update');
  await db.doc('settings/public').set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await audit(actor, 'settings.update', { doc: 'settings/public' }, patch);
  return { ok: true };
});

exports.replySupportTicket = callable({}, async (req) => {
  const actor = await getActor(req, 'registrations.review');
  const tid = id(req.data?.ticketId, 'ticketId');
  const reply = v.str(req.data?.reply, 'Reply', { min: 2, max: 3000 });
  const status = v.oneOf(req.data?.status || 'answered', ['open', 'answered', 'closed'], 'Status');
  const ref = db.doc(`supportTickets/${tid}`);
  const s = await ref.get();
  if (!s.exists) throw new HttpsError('not-found', 'Ticket not found');
  await ref.update({ reply, status, repliedBy: actor.uid, repliedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  await notify([s.data().uid], { title: 'Support reply', body: reply.slice(0, 200), type: 'support', link: '#/support' });
  await audit(actor, 'support.reply', { ticketId: tid }, { status });
  return { ok: true };
});

exports.markPaymentRefunded = callable({}, async (req) => {
  const actor = await getActor(req, 'payments.settings');
  const oid = id(req.data?.orderId, 'orderId');
  const note = v.str(req.data?.note, 'Note', { max: 300, optional: true });
  const ref = db.doc(`payments/${oid}`);
  const s = await ref.get();
  if (!s.exists || s.data().status !== 'paid') throw new HttpsError('failed-precondition', 'Only paid payments can be marked refunded');
  await ref.update({ status: 'refunded', needsRefund: false, refundNote: note, updatedAt: FieldValue.serverTimestamp() });
  await notify([s.data().uid], { title: 'Refund processed', body: `Your payment for ${s.data().tournamentTitle} was refunded.`, type: 'payment', link: '#/payments' });
  await audit(actor, 'payment.refund', { orderId: oid }, { note });
  return { ok: true };
});

exports.setUserBan = callable({}, async (req) => {
  const actor = await getActor(req, 'admins.manage'); // owner-only action
  const uid = id(req.data?.uid, 'uid');
  const banned = req.data?.banned === true;
  const s = await db.doc(`users/${uid}`).get();
  if (!s.exists) throw new HttpsError('not-found', 'User not found');
  if ((await db.doc(`admins/${uid}`).get()).exists) throw new HttpsError('failed-precondition', 'Remove admin access before banning this account');
  await s.ref.update({ banned, updatedAt: FieldValue.serverTimestamp() });
  await audit(actor, banned ? 'user.ban' : 'user.unban', { uid });
  return { ok: true };
});

exports.__internals = { rebuildLeaderboard };
