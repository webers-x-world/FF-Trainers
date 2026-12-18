'use strict';
const crypto = require('crypto');
const {
  db, admin, FieldValue, HttpsError, callable, requireAuth, requirePlayer, notify,
  paymentsEnabled, versionAllowed, perms, OWNER_EMAIL,
} = require('./core');
const v = require('./validators');

const entryRegsQuery = (tid, entryId) =>
  db.collection('registrations').where('tournamentId', '==', tid).where('entryId', '==', entryId);

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alike chars
function inviteCode() {
  const bytes = crypto.randomBytes(6);
  return [...bytes].map((b) => INVITE_ALPHABET[b % INVITE_ALPHABET.length]).join('');
}

/**
 * Called by every client right after sign-in (player site AND the Controller).
 * - Creates the users/{uid} doc (no privileged fields are ever taken from the client).
 * - Resolves owner / invited-admin access from SERVER data only and syncs custom claims.
 */
exports.syncAccess = callable({}, async (req) => {
  const auth = requireAuth(req);
  const { uid, token } = auth;
  const email = perms.normalizeEmail(token.email);
  if (token.email_verified !== true || !email) throw new HttpsError('permission-denied', 'A verified Google email is required');

  const userRef = db.doc(`users/${uid}`);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    await userRef.set({
      email, fullName: token.name || '', photoURL: token.picture || '',
      ffUid: '', ign: '', gameVersion: '', profileComplete: false, banned: false,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
  } else if (userSnap.data().banned) {
    throw new HttpsError('permission-denied', 'This account has been suspended');
  }

  let role = null;
  const adminRef = db.doc(`admins/${uid}`);
  if (perms.isOwnerIdentity(token, OWNER_EMAIL.value())) {
    role = 'owner';
    await adminRef.set({ email, role: 'owner', active: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  } else {
    const [adminSnap, inviteSnap] = await Promise.all([adminRef.get(), db.doc(`adminInvites/${email}`).get()]);
    if (adminSnap.exists && adminSnap.data().role === 'owner') {
      // Ownership moved to another email: demote stale owner doc.
      await adminRef.delete();
    } else if (adminSnap.exists && adminSnap.data().active === true && adminSnap.data().email === email) {
      role = adminSnap.data().role;
    } else if (inviteSnap.exists && perms.GRANTABLE_ROLES.includes(inviteSnap.data().role)) {
      role = inviteSnap.data().role;
      await adminRef.set({
        email, role, active: true, grantedBy: inviteSnap.data().grantedBy || null,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
      await inviteSnap.ref.delete();
    }
  }

  // Keep custom claims aligned (used only as a UX hint; real checks are server-side + rules read admins/{uid}).
  const record = await admin.auth().getUser(uid);
  const current = record.customClaims?.role || null;
  if (current !== role) await admin.auth().setCustomUserClaims(uid, role ? { role } : {});

  const u = (await userRef.get()).data();
  return { role, permissions: role ? perms.permissionsFor(role) : [], profileComplete: u.profileComplete === true, claimsChanged: current !== role };
});

/** Create/update the player's profile. Free Fire UID is unique across players. */
exports.upsertProfile = callable({}, async (req) => {
  const { uid, token } = await requirePlayer(req);
  const p = v.profile(req.data || {});
  const userRef = db.doc(`users/${uid}`);

  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const prev = userSnap.exists ? userSnap.data() : {};
    const newUidRef = db.doc(`ffUids/${p.ffUid}`);
    const newUidSnap = await tx.get(newUidRef);
    if (newUidSnap.exists && newUidSnap.data().uid !== uid) {
      throw new HttpsError('already-exists', 'This Free Fire UID is already linked to another account');
    }
    if (prev.ffUid && prev.ffUid !== p.ffUid) {
      const regs = await tx.get(db.collection('registrations').where('uid', '==', uid));
      const active = regs.docs.some((d) => ['pending_payment', 'pending', 'approved'].includes(d.data().status));
      if (active) throw new HttpsError('failed-precondition', 'You cannot change your Free Fire UID while you have active registrations. Contact support.');
      tx.delete(db.doc(`ffUids/${prev.ffUid}`));
    }
    tx.set(newUidRef, { uid, createdAt: FieldValue.serverTimestamp() });
    tx.set(userRef, {
      ...p,
      email: perms.normalizeEmail(token.email),
      photoURL: userSnap.exists ? prev.photoURL || token.picture || '' : token.picture || '',
      profileComplete: true,
      banned: prev.banned === true,
      createdAt: prev.createdAt || FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  return { ok: true };
});

async function loadOpenTournament(tx, tournamentId) {
  const snap = await tx.get(db.doc(`tournaments/${tournamentId}`));
  if (!snap.exists || snap.data().published !== true) throw new HttpsError('not-found', 'Tournament not found');
  const t = snap.data();
  if (t.status !== 'registration_open') throw new HttpsError('failed-precondition', 'Registration is not open');
  if (t.registrationClosesAt && t.registrationClosesAt.toMillis() < Date.now()) {
    throw new HttpsError('failed-precondition', 'Registration has closed');
  }
  return { ref: snap.ref, t };
}

exports.createTeam = callable({}, async (req) => {
  const { uid, user } = await requirePlayer(req);
  const tournamentId = v.str(req.data?.tournamentId, 'tournamentId', { max: 100 });
  const name = v.str(req.data?.name, 'Team name', { min: 2, max: 30 });
  if (!user?.profileComplete) throw new HttpsError('failed-precondition', 'Complete your profile first');

  return db.runTransaction(async (tx) => {
    const { t } = await loadOpenTournament(tx, tournamentId);
    if (t.teamSize < 2) throw new HttpsError('failed-precondition', 'This tournament does not use teams');
    if (!versionAllowed(t.gameVersion, user.gameVersion)) {
      throw new HttpsError('failed-precondition', `This tournament is for ${t.gameVersion === 'FF' ? 'Free Fire' : 'Free Fire MAX'} only`);
    }
    const mRef = db.doc(`teamMembers/${tournamentId}_${uid}`);
    if ((await tx.get(mRef)).exists) throw new HttpsError('already-exists', 'You are already in a team for this tournament');
    const teamRef = db.collection('teams').doc();
    const code = inviteCode();
    tx.set(teamRef, {
      tournamentId, name, captainUid: uid, inviteCode: code, registered: false,
      members: [{ uid, ign: user.ign, ffUid: user.ffUid, gameVersion: user.gameVersion }],
      memberUids: [uid], teamSize: t.teamSize,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(mRef, { teamId: teamRef.id, tournamentId, uid });
    return { teamId: teamRef.id, inviteCode: code };
  });
});

exports.joinTeam = callable({}, async (req) => {
  const { uid, user } = await requirePlayer(req);
  const code = v.str(req.data?.inviteCode, 'Invite code', { min: 6, max: 6 }).toUpperCase();
  if (!user?.profileComplete) throw new HttpsError('failed-precondition', 'Complete your profile first');

  const found = await db.collection('teams').where('inviteCode', '==', code).limit(1).get();
  if (found.empty) throw new HttpsError('not-found', 'Invalid invite code');
  const teamRef = found.docs[0].ref;

  return db.runTransaction(async (tx) => {
    const teamSnap = await tx.get(teamRef);
    if (!teamSnap.exists) throw new HttpsError('not-found', 'Team no longer exists');
    const team = teamSnap.data();
    const { t } = await loadOpenTournament(tx, team.tournamentId);
    if (team.registered) throw new HttpsError('failed-precondition', 'This team is already registered');
    if (team.members.length >= t.teamSize) throw new HttpsError('failed-precondition', 'Team is full');
    if (!versionAllowed(t.gameVersion, user.gameVersion)) {
      throw new HttpsError('failed-precondition', `This tournament is for ${t.gameVersion === 'FF' ? 'Free Fire' : 'Free Fire MAX'} only`);
    }
    const mRef = db.doc(`teamMembers/${team.tournamentId}_${uid}`);
    if ((await tx.get(mRef)).exists) throw new HttpsError('already-exists', 'You are already in a team for this tournament');
    tx.update(teamRef, {
      members: FieldValue.arrayUnion({ uid, ign: user.ign, ffUid: user.ffUid, gameVersion: user.gameVersion }),
      memberUids: FieldValue.arrayUnion(uid),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(mRef, { teamId: teamRef.id, tournamentId: team.tournamentId, uid });
    return { teamId: teamRef.id, tournamentId: team.tournamentId };
  });
});

/** Member leaves; captain leaving disbands the (unregistered) team. */
exports.leaveTeam = callable({}, async (req) => {
  const { uid } = await requirePlayer(req);
  const teamId = v.str(req.data?.teamId, 'teamId', { max: 100 });
  await db.runTransaction(async (tx) => {
    const teamRef = db.doc(`teams/${teamId}`);
    const snap = await tx.get(teamRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Team not found');
    const team = snap.data();
    if (!team.memberUids.includes(uid)) throw new HttpsError('permission-denied', 'You are not in this team');
    if (team.registered) throw new HttpsError('failed-precondition', 'Registered teams cannot be changed. Cancel the registration first.');
    if (team.captainUid === uid) {
      team.memberUids.forEach((m) => tx.delete(db.doc(`teamMembers/${team.tournamentId}_${m}`)));
      tx.delete(teamRef);
    } else {
      tx.update(teamRef, {
        members: team.members.filter((m) => m.uid !== uid),
        memberUids: FieldValue.arrayRemove(uid),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.delete(db.doc(`teamMembers/${team.tournamentId}_${uid}`));
    }
  });
  return { ok: true };
});

exports.registerForTournament = callable({}, async (req) => {
  const { uid, user } = await requirePlayer(req);
  const tournamentId = v.str(req.data?.tournamentId, 'tournamentId', { max: 100 });
  const teamId = req.data?.teamId ? v.str(req.data.teamId, 'teamId', { max: 100 }) : null;
  if (!user?.profileComplete) throw new HttpsError('failed-precondition', 'Complete your profile first');
  const payOn = await paymentsEnabled();

  const result = await db.runTransaction(async (tx) => {
    const { ref: tRef, t } = await loadOpenTournament(tx, tournamentId);
    if ((t.filledSlots || 0) >= t.maxSlots) throw new HttpsError('failed-precondition', 'This tournament is full');
    if (t.entryFee > 0 && !payOn) throw new HttpsError('failed-precondition', 'Paid entry is currently unavailable');

    let members; let entryId; let teamRef = null; let teamName = null;
    if (t.teamSize === 1) {
      members = [{ uid, ign: user.ign, ffUid: user.ffUid, gameVersion: user.gameVersion }];
      entryId = `solo_${uid}`;
    } else {
      if (!teamId) throw new HttpsError('invalid-argument', 'Select your team to register');
      teamRef = db.doc(`teams/${teamId}`);
      const teamSnap = await tx.get(teamRef);
      if (!teamSnap.exists || teamSnap.data().tournamentId !== tournamentId) throw new HttpsError('not-found', 'Team not found');
      const team = teamSnap.data();
      if (team.captainUid !== uid) throw new HttpsError('permission-denied', 'Only the team captain can register the team');
      if (team.registered) throw new HttpsError('already-exists', 'Team is already registered');
      if (team.members.length !== t.teamSize) throw new HttpsError('failed-precondition', `Your team needs exactly ${t.teamSize} players`);
      members = team.members; entryId = teamSnap.id; teamName = team.name;
    }

    const regRefs = members.map((m) => db.doc(`registrations/${tournamentId}_${m.uid}`));
    const userRefs = members.map((m) => db.doc(`users/${m.uid}`));
    const regSnaps = []; const userSnaps = [];
    for (const r of regRefs) regSnaps.push(await tx.get(r));
    for (const r of userRefs) userSnaps.push(await tx.get(r));

    members.forEach((m, i) => {
      const u = userSnaps[i].data();
      if (!u || u.banned) throw new HttpsError('permission-denied', `${m.ign} cannot take part`);
      if (!u.profileComplete) throw new HttpsError('failed-precondition', `${m.ign} must complete their profile`);
      if (!versionAllowed(t.gameVersion, u.gameVersion)) throw new HttpsError('failed-precondition', `${m.ign} is on the wrong game version for this tournament`);
      const ex = regSnaps[i].exists ? regSnaps[i].data() : null;
      if (ex && ex.status !== 'cancelled' && ex.status !== 'rejected') throw new HttpsError('already-exists', `${m.ign} is already registered for this tournament`);
    });

    const paid = t.entryFee > 0;
    const status = paid ? 'pending_payment' : (t.autoApprove ? 'approved' : 'pending');
    const slotNo = (t.slotCounter || 0) + 1;
    tx.update(tRef, { filledSlots: FieldValue.increment(1), slotCounter: slotNo, updatedAt: FieldValue.serverTimestamp() });
    if (teamRef) tx.update(teamRef, { registered: true, updatedAt: FieldValue.serverTimestamp() });

    members.forEach((m, i) => {
      const u = userSnaps[i].data();
      tx.set(regRefs[i], {
        tournamentId, tournamentTitle: t.title, game: t.game, mode: t.mode, uid: m.uid, entryId,
        teamId: teamRef ? teamRef.id : null, teamName, isCaptain: m.uid === uid,
        fullName: u.fullName, email: u.email, ign: u.ign, ffUid: u.ffUid, gameVersion: u.gameVersion,
        status, paymentStatus: paid ? 'unpaid' : 'free', amount: t.entryFee, slotNo, reviewNote: '',
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
    });
    return { entryId, status, paid, memberUids: members.map((m) => m.uid), title: t.title };
  });

  const msg = result.paid
    ? 'Registration reserved. Complete the payment within 15 minutes to confirm your slot.'
    : result.status === 'approved' ? 'You are in! Your registration is approved.' : 'Registration received. Waiting for admin approval.';
  await notify(result.memberUids, { title: result.title, body: msg, type: 'registration', link: `#/tournament/${tournamentId}` });
  return { entryId: result.entryId, status: result.status, requiresPayment: result.paid };
});

exports.cancelRegistration = callable({}, async (req) => {
  const { uid } = await requirePlayer(req);
  const tournamentId = v.str(req.data?.tournamentId, 'tournamentId', { max: 100 });
  const entryId = v.str(req.data?.entryId, 'entryId', { max: 100 });

  await db.runTransaction(async (tx) => {
    const tRef = db.doc(`tournaments/${tournamentId}`);
    const tSnap = await tx.get(tRef);
    const regs = await tx.get(entryRegsQuery(tournamentId, entryId));
    if (!tSnap.exists || regs.empty) throw new HttpsError('not-found', 'Registration not found');
    const t = tSnap.data();
    const live = regs.docs.filter((d) => ['pending_payment', 'pending', 'approved'].includes(d.data().status));
    if (!live.length) throw new HttpsError('failed-precondition', 'This registration is not active');
    const captain = live.find((d) => d.data().isCaptain);
    if (!captain || captain.data().uid !== uid) throw new HttpsError('permission-denied', 'Only the captain (or solo player) can cancel');
    if (captain.data().paymentStatus === 'paid') throw new HttpsError('failed-precondition', 'This entry is paid. Please contact support for a refund request.');
    if (t.status !== 'registration_open') throw new HttpsError('failed-precondition', 'Registration is closed. Contact support.');

    live.forEach((d) => tx.update(d.ref, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() }));
    tx.update(tRef, { filledSlots: FieldValue.increment(-1), updatedAt: FieldValue.serverTimestamp() });
    const teamId = captain.data().teamId;
    if (teamId) tx.update(db.doc(`teams/${teamId}`), { registered: false, updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

exports.createSupportTicket = callable({}, async (req) => {
  const { uid, user } = await requirePlayer(req);
  const subject = v.str(req.data?.subject, 'Subject', { min: 3, max: 120 });
  const message = v.str(req.data?.message, 'Message', { min: 10, max: 3000 });
  const category = v.oneOf(req.data?.category || 'general', ['general', 'registration', 'payment', 'room', 'result', 'account'], 'Category');
  const open = await db.collection('supportTickets').where('uid', '==', uid).get();
  if (open.docs.filter((d) => d.data().status === 'open').length >= 5) {
    throw new HttpsError('resource-exhausted', 'You already have 5 open tickets. Please wait for a reply.');
  }
  const ref = await db.collection('supportTickets').add({
    uid, email: user?.email || '', ign: user?.ign || '', subject, message, category, status: 'open',
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id };
});
