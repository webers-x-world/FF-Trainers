'use strict';
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();
const { FieldValue, Timestamp } = admin.firestore;
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');
const { defineString } = require('firebase-functions/params');
const perms = require('./permissions');
const { ValidationError } = require('./validators');

const REGION = 'asia-south1'; // Mumbai
// Set in functions/.env  ->  OWNER_EMAIL=you@gmail.com   (never in frontend code)
const OWNER_EMAIL = defineString('OWNER_EMAIL');

/** onCall wrapper: uniform error mapping, CORS open (every call still needs a valid Firebase ID token). */
function callable(opts, handler) {
  const options = { region: REGION, cors: true, ...(opts || {}) };
  return onCall(options, async (req) => {
    try {
      return await handler(req);
    } catch (e) {
      if (e instanceof HttpsError) throw e;
      if (e instanceof ValidationError) throw new HttpsError('invalid-argument', e.message);
      logger.error('Unhandled function error', e);
      throw new HttpsError('internal', 'Something went wrong. Please try again.');
    }
  });
}

/** Any signed-in Google user. */
function requireAuth(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Please sign in first');
  const provider = req.auth.token?.firebase?.sign_in_provider;
  if (provider !== 'google.com') throw new HttpsError('permission-denied', 'Google sign-in is required');
  return req.auth;
}

/** Signed-in, not banned. Returns { uid, token, user }. */
async function requirePlayer(req) {
  const auth = requireAuth(req);
  const snap = await db.doc(`users/${auth.uid}`).get();
  const user = snap.exists ? snap.data() : null;
  if (user?.banned) throw new HttpsError('permission-denied', 'This account has been suspended');
  return { uid: auth.uid, token: auth.token, user };
}

/**
 * Server-side permission check. Role is read from Firestore (admins/{uid}) on EVERY call,
 * never trusted from the client. The owner is derived only from the OWNER_EMAIL server param.
 */
async function getActor(req, permission) {
  const auth = requireAuth(req);
  const token = auth.token;
  let doc = null;
  if (perms.isOwnerIdentity(token, OWNER_EMAIL.value())) {
    doc = { role: 'owner', active: true, email: perms.normalizeEmail(token.email) };
  } else {
    const snap = await db.doc(`admins/${auth.uid}`).get();
    if (snap.exists) {
      const d = snap.data();
      const emailOk = token.email_verified === true && perms.normalizeEmail(token.email) === d.email;
      // 'owner' on a stored doc is only valid for the live owner identity (handled above).
      if (emailOk && d.role !== 'owner') doc = d;
    }
  }
  if (!doc || !perms.hasPermission(doc, permission)) {
    throw new HttpsError('permission-denied', 'You do not have permission for this action');
  }
  return { uid: auth.uid, email: perms.normalizeEmail(token.email), role: doc.role };
}

async function audit(actor, action, target, details = {}) {
  await db.collection('auditLogs').add({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action,
    target,
    details,
    createdAt: FieldValue.serverTimestamp(),
  });
}

/** Per-user in-app notifications (batched). */
async function notify(uids, { title, body, type = 'info', link = '' }) {
  const unique = [...new Set(uids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += 400) {
    const batch = db.batch();
    for (const uid of unique.slice(i, i + 400)) {
      batch.set(db.collection('notifications').doc(), {
        uid, title, body, type, link, read: false, createdAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

async function deleteQuery(query, batchSize = 400) {
  for (;;) {
    const snap = await query.limit(batchSize).get();
    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.size < batchSize) return;
  }
}

const toTs = (d) => (d ? Timestamp.fromDate(d) : null);

async function paymentsEnabled() {
  const s = await db.doc('settings/public').get();
  return s.exists && s.data().paymentsEnabled === true;
}

/** Compatibility of a player's game version with a tournament. */
function versionAllowed(tournamentVersion, playerVersion) {
  return tournamentVersion === 'BOTH' || tournamentVersion === playerVersion;
}

module.exports = {
  admin, db, FieldValue, Timestamp, HttpsError, logger, REGION, OWNER_EMAIL,
  callable, requireAuth, requirePlayer, getActor, audit, notify, deleteQuery, toTs,
  paymentsEnabled, versionAllowed, perms,
};
