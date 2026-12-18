import { html } from '../ui.js';
import { state } from '../store.js';

// TEMPLATE TEXT: have a qualified lawyer review before launch, especially the paid-entry and prize sections.
const UPDATED = '1 January 2027';

export default function legal(root, { doc }) {
  const s = state.settings || {};
  const contact = s.supportEmail ? html`<a href="mailto:${s.supportEmail}" style="text-decoration:underline">${s.supportEmail}</a>` : html`<a href="#/support" style="text-decoration:underline">Support</a>`;
  root.innerHTML = html`<div class="pagehead"><h1>Terms &amp; Privacy</h1><p>Last updated ${UPDATED}</p></div>
  <div class="tabs" role="tablist"><a class="tab ${doc === 'terms' ? 'on' : ''}" href="#/terms" role="tab">Terms of Use</a><a class="tab ${doc === 'privacy' ? 'on' : ''}" href="#/privacy" role="tab">Privacy Policy</a></div>
  <article class="card pad-lg prose">${doc === 'terms' ? terms(contact) : privacy(contact)}</article>`.s;
}

const terms = (contact) => html`
<h3>1. About FF Trainers</h3><p>FF Trainers organises community tournaments for Free Fire and Free Fire MAX. We are an independent organiser and are not affiliated with, endorsed by or sponsored by Garena. Free Fire is a trademark of its owner.</p>
<h3>2. Your account</h3><ul><li>You sign in with Google. You are responsible for activity on your account.</li><li>The Free Fire UID and in-game name you provide must be your own and must be accurate.</li><li>One person, one account. Sharing or selling accounts is not allowed.</li></ul>
<h3>3. Eligibility</h3><p>You must be old enough to enter into these terms where you live. If you are under 18, you need permission from a parent or guardian before taking part, particularly in any paid tournament.</p>
<h3>4. Tournaments and registration</h3><ul><li>Each tournament lists its mode, game version, schedule, slots, rules and entry fee. Registration is accepted only while it is open and slots remain.</li><li>Organisers may approve or reject registrations, change schedules, or cancel a tournament. Players are notified in the app.</li><li>Room ID and password are shared only with approved players and must not be passed on to anyone else.</li></ul>
<h3>5. Fair play</h3><p>Hacks, cheats, third-party tools, teaming with opponents, exploiting bugs, impersonation and abusive behaviour lead to disqualification and possible removal from future events. Organiser decisions on disputes are final.</p>
<h3>6. Paid entries, prizes and refunds</h3><ul><li>Paid entry is optional and offered only on tournaments that clearly show an entry fee. Payments are processed by Razorpay; we never see or store your card or UPI details.</li><li>A paid slot is confirmed only after the payment is verified by our servers.</li><li>If a tournament is cancelled by us, paid entries are refunded. Otherwise refund requests are handled through Support on a case-by-case basis.</li><li>Prize pools and payout details are shown on each tournament. Prizes are paid after results are verified.</li></ul>
<h3>7. Liability</h3><p>Tournaments depend on third-party game servers and your own device and connection. We are not responsible for disconnections, game bugs or service interruptions, and we provide the service on an "as is" basis to the extent permitted by law.</p>
<h3>8. Changes and contact</h3><p>We may update these terms and will change the date above when we do. Questions: ${contact}.</p>`;

const privacy = (contact) => html`
<h3>1. What we collect</h3><ul><li><b>From Google sign-in:</b> your name, email address and profile photo.</li><li><b>From you:</b> Free Fire UID, in-game name and game version.</li><li><b>From your activity:</b> tournament registrations, teams, results, support tickets and notifications.</li><li><b>Payments:</b> order ID, amount and status. Payment instrument details are handled entirely by Razorpay.</li></ul>
<h3>2. Why we use it</h3><p>To run tournaments: verify entries, release room details to the right players, publish results and leaderboards, process payments, answer support requests and keep the service safe.</p>
<h3>3. What is public</h3><p>Your in-game name, team name and tournament results may appear on leaderboards and result pages. Your email, full name and UID are visible only to you and to authorised FF Trainers administrators.</p>
<h3>4. Where it is stored</h3><p>Data is stored with Google Firebase (Authentication, Firestore, Cloud Functions). Payments are processed by Razorpay. These providers process data under their own terms and security practices.</p>
<h3>5. Sharing</h3><p>We do not sell your personal data. We share it only with the service providers above, or when required by law.</p>
<h3>6. Your choices</h3><p>You can update your profile at any time. To request a copy or deletion of your data, contact ${contact}. Some records, such as payment history, may need to be kept for accounting and legal reasons.</p>
<h3>7. Security</h3><p>Admin tools require server-verified permission, private tournament data is protected by database rules, and secrets are never stored in the website code. No online service is perfectly secure, so please protect your Google account.</p>
<h3>8. Contact</h3><p>${contact}</p>`;
