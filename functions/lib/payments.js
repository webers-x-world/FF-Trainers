'use strict';
const crypto = require('crypto');
const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret, defineString } = require('firebase-functions/params');
const {
  db, FieldValue, HttpsError, REGION, logger, callable, requirePlayer, notify, paymentsEnabled,
} = require('./core');
const v = require('./validators');

// Razorpay credentials. Key SECRET and webhook secret live in Secret Manager (never in code / frontend).
//   firebase functions:secrets:set RAZORPAY_KEY_SECRET
//   firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET
const RZP_KEY_ID = defineString('RAZORPAY_KEY_ID', { default: '' }); // public key id, safe to expose
const RZP_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');
const RZP_WEBHOOK_SECRET = defineSecret('RAZORPAY_WEBHOOK_SECRET');

const entryRegsQuery = (tid, entryId) =>
  db.collection('registrations').where('tournamentId', '==', tid).where('entryId', '==', entryId);

const hmacHex = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'utf8'); const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function rzpRequest(path, body) {
  const auth = Buffer.from(`${RZP_KEY_ID.value()}:${RZP_KEY_SECRET.value()}`).toString('base64');
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    logger.error('Razorpay error', res.status, json);
    throw new HttpsError('unavailable', 'Payment provider error. Please try again.');
  }
  return json;
}

/** Player starts a payment for a pending_payment registration they are responsible for. */
exports.createPaymentOrder = callable({ secrets: [RZP_KEY_SECRET] }, async (req) => {
  const { uid } = await requirePlayer(req);
  const tournamentId = v.str(req.data?.tournamentId, 'tournamentId', { max: 100 });
  const entryId = v.str(req.data?.entryId, 'entryId', { max: 100 });
  if (!(await paymentsEnabled()) || !RZP_KEY_ID.value()) throw new HttpsError('failed-precondition', 'Payments are currently unavailable');

  const [tSnap, regs] = await Promise.all([db.doc(`tournaments/${tournamentId}`).get(), entryRegsQuery(tournamentId, entryId).get()]);
  if (!tSnap.exists) throw new HttpsError('not-found', 'Tournament not found');
  const captain = regs.docs.find((d) => d.data().isCaptain);
  if (!captain || captain.data().uid !== uid) throw new HttpsError('permission-denied', 'Only the captain (or solo player) can pay');
  const live = regs.docs.filter((d) => d.data().status === 'pending_payment');
  if (!live.length) throw new HttpsError('failed-precondition', 'Nothing to pay for this registration');
  const t = tSnap.data();
  const amount = Number(t.entryFee) * 100; // paise, always taken from the server-side tournament doc
  if (!(amount > 0)) throw new HttpsError('failed-precondition', 'This tournament is free');

  const existing = await db.collection('payments')
    .where('uid', '==', uid).where('entryId', '==', entryId).where('status', '==', 'created').limit(1).get();
  if (!existing.empty && existing.docs[0].data().tournamentId === tournamentId) {
    const p = existing.docs[0].data();
    return { orderId: p.orderId, amount: p.amount, currency: p.currency, keyId: RZP_KEY_ID.value(), title: t.title };
  }

  const order = await rzpRequest('/orders', {
    amount, currency: 'INR', receipt: `ff_${tournamentId}_${entryId}`.slice(0, 40),
    notes: { tournamentId, entryId, uid },
  });
  await db.doc(`payments/${order.id}`).set({
    orderId: order.id, uid, tournamentId, tournamentTitle: t.title, entryId, amount, currency: 'INR',
    provider: 'razorpay', status: 'created', paymentId: null, needsRefund: false,
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
  });
  return { orderId: order.id, amount, currency: 'INR', keyId: RZP_KEY_ID.value(), title: t.title };
});

/** Idempotent. Marks payment paid and moves registrations forward. Used by verifyPayment AND the webhook. */
async function settlePayment(orderId, paymentId, paidAmount) {
  const notifyUids = []; let title = ''; let tournamentId = '';
  await db.runTransaction(async (tx) => {
    const pRef = db.doc(`payments/${orderId}`);
    const pSnap = await tx.get(pRef);
    if (!pSnap.exists) throw new HttpsError('not-found', 'Unknown order');
    const p = pSnap.data();
    if (p.status === 'paid') return; // already settled
    if (paidAmount !== undefined && Number(paidAmount) !== p.amount) {
      tx.update(pRef, { status: 'amount_mismatch', paymentId, updatedAt: FieldValue.serverTimestamp() });
      logger.error('Amount mismatch', orderId, paidAmount, p.amount);
      return;
    }
    const tRef = db.doc(`tournaments/${p.tournamentId}`);
    const tSnap = await tx.get(tRef);
    const regs = await tx.get(entryRegsQuery(p.tournamentId, p.entryId));
    const t = tSnap.exists ? tSnap.data() : {};
    const waiting = regs.docs.filter((d) => d.data().status === 'pending_payment');
    title = p.tournamentTitle; tournamentId = p.tournamentId;

    if (!waiting.length) {
      // Paid after the slot expired/cancelled -> keep the money trail, flag for manual refund.
      tx.update(pRef, { status: 'paid', paymentId, needsRefund: true, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      return;
    }
    const next = t.autoApprove ? 'approved' : 'pending';
    waiting.forEach((d) => {
      tx.update(d.ref, { status: next, paymentStatus: 'paid', paymentOrderId: orderId, updatedAt: FieldValue.serverTimestamp() });
      notifyUids.push(d.data().uid);
    });
    tx.update(pRef, { status: 'paid', paymentId, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  });
  if (notifyUids.length) {
    await notify(notifyUids, { title, body: 'Payment received. Your registration is confirmed and awaiting final approval if required.', type: 'payment', link: `#/tournament/${tournamentId}` });
  }
}

/** Optional fast-path from the browser after Checkout success. Webhook remains the source of truth. */
exports.verifyPayment = callable({ secrets: [RZP_KEY_SECRET] }, async (req) => {
  const { uid } = await requirePlayer(req);
  const orderId = v.str(req.data?.orderId, 'orderId', { max: 60 });
  const paymentId = v.str(req.data?.paymentId, 'paymentId', { max: 60 });
  const signature = v.str(req.data?.signature, 'signature', { max: 200 });
  const pSnap = await db.doc(`payments/${orderId}`).get();
  if (!pSnap.exists || pSnap.data().uid !== uid) throw new HttpsError('not-found', 'Order not found');
  const expected = hmacHex(RZP_KEY_SECRET.value(), `${orderId}|${paymentId}`);
  if (!safeEqualHex(expected, signature)) throw new HttpsError('permission-denied', 'Payment signature mismatch');
  await settlePayment(orderId, paymentId);
  return { ok: true };
});

/** Razorpay webhook (configure URL in Razorpay dashboard). Verified against the RAW body. */
exports.razorpayWebhook = onRequest({ region: REGION, secrets: [RZP_WEBHOOK_SECRET] }, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
  const sig = req.get('x-razorpay-signature');
  const expected = hmacHex(RZP_WEBHOOK_SECRET.value(), req.rawBody);
  if (!sig || !safeEqualHex(expected, sig)) { logger.warn('Webhook signature rejected'); res.status(400).send('Invalid signature'); return; }
  try {
    const event = req.body?.event;
    const payment = req.body?.payload?.payment?.entity;
    if (event === 'payment.captured' || event === 'order.paid') {
      const orderId = payment?.order_id || req.body?.payload?.order?.entity?.id;
      const paymentId = payment?.id || null;
      const amount = payment?.amount ?? req.body?.payload?.order?.entity?.amount_paid;
      if (orderId) await settlePayment(orderId, paymentId, amount);
    } else if (event === 'payment.failed' && payment?.order_id) {
      const ref = db.doc(`payments/${payment.order_id}`);
      const s = await ref.get();
      if (s.exists && s.data().status === 'created') {
        await ref.update({ lastFailure: payment.error_description || 'failed', updatedAt: FieldValue.serverTimestamp() });
      }
    }
    res.status(200).send('ok');
  } catch (e) {
    logger.error('Webhook processing error', e);
    res.status(500).send('error'); // Razorpay will retry
  }
});

/** Frees slots held by unpaid registrations after 15 minutes. */
exports.expirePendingPayments = onSchedule({ region: REGION, schedule: 'every 15 minutes' }, async () => {
  const cutoff = new Date(Date.now() - 15 * 60 * 1000);
  const snap = await db.collection('registrations').where('status', '==', 'pending_payment').get();
  const stale = snap.docs.filter((d) => d.data().createdAt && d.data().createdAt.toDate() < cutoff);
  const groups = new Map();
  stale.forEach((d) => groups.set(`${d.data().tournamentId}|${d.data().entryId}`, [...(groups.get(`${d.data().tournamentId}|${d.data().entryId}`) || []), d]));
  for (const [key, docs] of groups) {
    const [tournamentId, entryId] = key.split('|');
    await db.runTransaction(async (tx) => {
      const regs = await tx.get(entryRegsQuery(tournamentId, entryId));
      const waiting = regs.docs.filter((d) => d.data().status === 'pending_payment');
      if (!waiting.length) return;
      waiting.forEach((d) => tx.update(d.ref, { status: 'cancelled', reviewNote: 'Payment not completed in time', updatedAt: FieldValue.serverTimestamp() }));
      tx.update(db.doc(`tournaments/${tournamentId}`), { filledSlots: FieldValue.increment(-1) });
      const teamId = waiting[0].data().teamId;
      if (teamId) tx.update(db.doc(`teams/${teamId}`), { registered: false });
    });
    await notify(docs.map((d) => d.data().uid), { title: docs[0].data().tournamentTitle, body: 'Your slot was released because the payment was not completed in 15 minutes.', type: 'payment', link: `#/tournament/${tournamentId}` });
  }
  logger.info(`Expired ${groups.size} unpaid entries`);
});
