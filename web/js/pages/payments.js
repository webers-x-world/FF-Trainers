import { db, collection, query, where, orderBy } from '../firebase.js';
import { state } from '../store.js';
import { html, fmtDate, inrAmt } from '../ui.js';
import { watchQuery } from './_shared.js';

const LABEL = { created: ['warn', 'Not completed'], paid: ['ok', 'Paid'], refunded: ['', 'Refunded'], amount_mismatch: ['red', 'Under review'] };

export default function payments(root) {
  root.innerHTML = html`<div class="pagehead"><h1>Payment history</h1><p>Entry-fee payments made through Razorpay (UPI, cards, netbanking). Payment is confirmed on our server, never only in your browser.</p></div><div id="l"><div class="skel"></div></div>`.s;
  return watchQuery(query(collection(db, 'payments'), where('uid', '==', state.user.uid), orderBy('createdAt', 'desc')), (list) => {
    const paid = list.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount / 100, 0);
    root.querySelector('#l').innerHTML = list.length ? html`<div class="card" style="margin-bottom:1rem"><span class="muted small">Total paid</span><div style="font:700 2rem var(--font-h)">${inrAmt(paid)}</div></div>
      <div class="tablewrap"><table><thead><tr><th>Date</th><th>Tournament</th><th class="num">Amount</th><th>Status</th><th>Order ID</th></tr></thead><tbody>
      ${list.map((p) => { const [c, l] = LABEL[p.status] || ['', p.status]; return html`<tr><td>${fmtDate(p.createdAt)}</td><td>${p.tournamentTitle}</td><td class="num">${inrAmt(p.amount / 100)}</td><td><span class="badge ${c}">${l}</span>${p.needsRefund ? html` <span class="badge warn">Refund pending</span>` : ''}</td><td class="muted small">${p.orderId}</td></tr>`; })}</tbody></table></div>
      <p class="hint">Problem with a payment? Open a ticket in <a href="#/support" style="text-decoration:underline">Support</a> and quote the Order ID.</p>`.s
      : html`<div class="empty"><b>No payments yet</b>Free tournaments need no payment. Paid entries will be listed here.</div>`.s;
  }, () => { root.querySelector('#l').innerHTML = '<div class="empty"><b>Could not load payments</b></div>'; });
}
