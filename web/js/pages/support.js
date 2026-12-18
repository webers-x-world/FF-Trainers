import { db, collection, query, where, orderBy } from '../firebase.js';
import { state, subscribe } from '../store.js';
import { api } from '../api.js';
import { html, fmtDate, busy, toast } from '../ui.js';
import { watchQuery } from './_shared.js';

const CATS = [['general', 'General'], ['registration', 'Registration'], ['payment', 'Payment / refund'], ['room', 'Room details'], ['result', 'Results'], ['account', 'Account']];
const ST = { open: ['warn', 'Open'], answered: ['ok', 'Answered'], closed: ['', 'Closed'] };

export default function support(root) {
  const s0 = state.settings || {};
  root.innerHTML = html`<div class="pagehead"><h1>Support</h1><p>Questions about a registration, payment, room or result? Send us a ticket and we will reply here and in your notifications.</p></div>
  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start">
    <form class="card pad-lg" id="f" novalidate>
      <div class="field"><label for="cat">Topic</label><select id="cat">${CATS.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></div>
      <div class="field"><label for="sub">Subject</label><input id="sub" maxlength="120" required></div>
      <div class="field"><label for="msg">Message</label><textarea id="msg" maxlength="3000" required placeholder="Include the tournament name, your in-game name and any Order ID."></textarea></div>
      <button class="btn block" type="submit">Send ticket</button>
      <p class="hint" id="contact"></p>
    </form>
    <div><h2 style="font-size:1.3rem">My tickets</h2><div id="t" class="stack"><div class="skel" style="min-height:120px"></div></div></div>
  </div>`.s;

  const renderContact = () => {
    const s = state.settings || {};
    root.querySelector('#contact').innerHTML = [s.supportEmail ? `Email: ${esc(s.supportEmail)}` : '', s.whatsappUrl ? `<a href="${esc(s.whatsappUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:underline">WhatsApp community</a>` : ''].filter(Boolean).join(' · ');
  };
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  renderContact(); void s0;

  root.querySelector('#f').onsubmit = (e) => {
    e.preventDefault();
    const subject = root.querySelector('#sub').value.trim(); const message = root.querySelector('#msg').value.trim();
    if (subject.length < 3) return toast('Add a subject (at least 3 characters).');
    if (message.length < 10) return toast('Please describe the problem in at least 10 characters.');
    return busy(root.querySelector('button[type=submit]'), async () => {
      await api.createTicket({ category: root.querySelector('#cat').value, subject, message });
      root.querySelector('#sub').value = ''; root.querySelector('#msg').value = ''; toast('Ticket sent. We will get back to you soon.', 'ok');
    });
  };

  const off = watchQuery(query(collection(db, 'supportTickets'), where('uid', '==', state.user.uid), orderBy('createdAt', 'desc')), (list) => {
    root.querySelector('#t').innerHTML = list.length ? list.map((t) => { const [c, l] = ST[t.status] || ['', t.status]; return html`<div class="card"><div class="flex between"><b>${t.subject}</b><span class="badge ${c}">${l}</span></div>
      <p class="muted small" style="white-space:pre-wrap;margin:.5rem 0">${t.message}</p><div class="muted small">${fmtDate(t.createdAt)}</div>
      ${t.reply ? html`<div class="room" style="margin-top:.7rem"><div class="small" style="color:#ff6b79;font-weight:700">REPLY · ${fmtDate(t.repliedAt)}</div><p style="margin:.3rem 0 0;white-space:pre-wrap">${t.reply}</p></div>` : ''}</div>`.s; }).join('')
      : '<div class="empty">No tickets yet.</div>';
  }, () => { root.querySelector('#t').innerHTML = '<div class="empty">Could not load tickets.</div>'; });
  const un = subscribe(renderContact);
  return () => { off(); un(); };
}
