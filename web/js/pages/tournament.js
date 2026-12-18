import { db, doc, collection, query, where, onSnapshot, getDoc } from '../firebase.js';
import { state, subscribe } from '../store.js';
import { api } from '../api.js';
import {
  html, toast, busy, confirmModal, copyText, fmtDate, timeLeft, inr, inrAmt, MODE_LABEL, VERSION_LABEL, effectiveStatus, statusBadge, regBadge, isFull, gameLabel,
} from '../ui.js';
import { watchQuery } from './_shared.js';

const LIVE = ['pending_payment', 'pending', 'approved'];

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = res; s.onerror = () => rej(new Error('Could not load the payment window. Check your connection.')); document.head.appendChild(s);
  });
}

/** Re-render a region without losing what the user is typing. */
function keepInputs(el, render) {
  const saved = {}; el.querySelectorAll('input[id]').forEach((i) => { saved[i.id] = i.value; });
  const active = document.activeElement?.id;
  el.innerHTML = render();
  Object.entries(saved).forEach(([id, v]) => { const i = el.querySelector(`#${id}`); if (i) i.value = v; });
  if (active) el.querySelector(`#${active}`)?.focus();
}

export default function tournament(root, { id }) {
  const S = { t: undefined, matches: [], regs: [], teams: [], rooms: {}, lb: null };
  const unsubs = [];
  let roomPoll = null; let tick = null;

  root.innerHTML = html`<a class="muted small" href="#/" id="back">← Back</a>
    <div id="info"></div>
    <div class="section" id="action"></div>
    <div class="section" id="schedule"></div>
    <div class="section" id="lb"></div>
    <div class="section" id="rules"></div>`.s;
  // After a "not found" render the sections are gone; return an inert stand-in so late snapshots cannot throw.
  const inert = () => ({ innerHTML: '', setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
  const $ = (s) => root.querySelector(s) || inert();
  const uid = () => state.user?.uid;
  let lastUid;

  // ---------- derived ----------
  const myLive = () => S.regs.find((r) => LIVE.includes(r.status));
  const myLast = () => [...S.regs].filter((r) => !LIVE.includes(r.status)).sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0))[0];
  const myTeam = () => S.teams.find((tm) => tm.tournamentId === id);
  const approved = () => myLive()?.status === 'approved';

  // ---------- renderers ----------
  function renderInfo() {
    const t = S.t;
    if (t === undefined) { $('#info').innerHTML = '<div class="skel"></div>'; return; }
    if (t === null) { root.innerHTML = html`<div class="empty"><b>Tournament not found</b>It may have been removed or is not published yet.<br><br><a class="btn" href="#/br">Browse tournaments</a></div>`.s; return; }
    const st = effectiveStatus(t); const closes = t.registrationClosesAt?.toDate?.();
    $('#back').setAttribute('href', t.game === 'BR' ? '#/br' : '#/cs');
    $('#info').innerHTML = html`<div class="pagehead">
      <div class="flex" style="margin-bottom:.6rem"><span class="badge red">${gameLabel(t.game)}</span><span class="badge red">${MODE_LABEL[t.mode]}</span><span class="badge">${VERSION_LABEL[t.gameVersion]}</span>${statusBadge(st)}</div>
      <h1>${t.title}</h1>
      ${t.description ? html`<p style="white-space:pre-wrap">${t.description}</p>` : ''}
    </div>
    <div class="card"><div class="kv" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
      <div><b>${fmtDate(t.startsAt)}</b><span>Starts</span></div>
      <div><b>${st === 'registration_open' && closes ? `${timeLeft(closes)} left` : fmtDate(t.registrationClosesAt)}</b><span>${st === 'registration_open' ? 'Registration closes in' : 'Registration closed'}</span></div>
      <div><b>${inr(t.entryFee)}</b><span>Entry fee</span></div>
      <div><b>${t.prizePool ? inrAmt(t.prizePool) : '—'}</b><span>Prize pool</span></div>
      <div><b>${t.filledSlots || 0} / ${t.maxSlots}</b><span>Slots filled</span></div>
      ${t.map ? html`<div><b>${t.map}</b><span>Map</span></div>` : ''}
    </div>${t.prizeDescription ? html`<p class="muted small" style="margin:.8rem 0 0;white-space:pre-wrap">🏆 ${t.prizeDescription}</p>` : ''}</div>`.s;
    $('#rules').innerHTML = t.rules ? html`<h2>Rules</h2><div class="card"><p style="white-space:pre-wrap;margin:0">${t.rules}</p></div>`.s : '';
  }

  function teamBlock(t) {
    const team = myTeam();
    if (!team) {
      return html`<div class="grid cols">
        <div class="card"><h3>Create a team</h3><p class="muted small">You become the captain and get an invite code for your teammates (${t.teamSize} players total).</p>
          <div class="field"><label for="team-name">Team name</label><input id="team-name" maxlength="30" placeholder="e.g. Red Dragons" autocomplete="off"></div>
          <button class="btn block" data-act="create-team">Create team</button></div>
        <div class="card"><h3>Join a team</h3><p class="muted small">Ask your captain for the 6-character invite code.</p>
          <div class="field"><label for="join-code">Invite code</label><input id="join-code" maxlength="6" placeholder="ABC123" autocomplete="off" style="text-transform:uppercase;letter-spacing:.2em"></div>
          <button class="btn block dark" data-act="join-team">Join team</button></div></div>`;
    }
    const isCap = team.captainUid === uid(); const full = team.members.length === t.teamSize;
    return html`<div class="card"><div class="flex between"><h3 style="margin:0">Team: ${team.name}</h3><span class="badge ${full ? 'ok' : 'warn'}">${team.members.length}/${t.teamSize} players</span></div>
      <div class="stack" style="margin-top:1rem">
        ${team.members.map((m) => html`<div class="flex between" style="background:var(--black);border:1px solid var(--line);border-radius:10px;padding:.5rem .8rem"><span><b>${m.ign}</b> <span class="muted small">UID ${m.ffUid}</span></span>${m.uid === team.captainUid ? html`<span class="badge red">Captain</span>` : ''}</div>`)}
        ${Array.from({ length: t.teamSize - team.members.length }, () => html`<div class="muted small" style="border:1px dashed var(--grey-3);border-radius:10px;padding:.5rem .8rem">Waiting for player…</div>`)}
      </div>
      ${isCap && !full ? html`<div style="margin-top:1rem"><label>Invite code (share with teammates)</label><div class="copy"><span style="letter-spacing:.25em;font-size:1.2rem">${team.inviteCode}</span><button class="btn sm dark" data-act="copy" data-v="${team.inviteCode}">Copy</button></div></div>` : ''}
      <div class="flex" style="margin-top:1rem">
        ${isCap ? html`<button class="btn" data-act="register" data-team="${team.id}" ${full ? '' : 'disabled'}>Register team · ${inr(t.entryFee)}</button>` : html`<span class="muted small">Only the captain can register the team.</span>`}
        <button class="btn ghost" data-act="leave-team" data-team="${team.id}">${isCap ? 'Disband team' : 'Leave team'}</button>
      </div></div>`;
  }

  function renderAction() {
    const t = S.t; if (!t) return;
    const st = effectiveStatus(t); const u = state.user; const p = state.profile;
    let body;
    const reg = myLive(); const last = myLast();
    if (!u) body = html`<div class="card center"><h3>Want to play?</h3><p class="muted">Sign in with Google to register for this tournament.</p><a class="btn" href="#/login?next=${encodeURIComponent(`/tournament/${id}`)}">Login to register</a></div>`;
    else if (!p?.profileComplete) body = html`<div class="card center"><h3>One more step</h3><p class="muted">Add your Free Fire UID and in-game name before you register.</p><a class="btn" href="#/profile">Complete profile</a></div>`;
    else if (reg) {
      const cap = reg.isCaptain; const unpaid = reg.status === 'pending_payment';
      body = html`<div class="card"><div class="flex between"><h3 style="margin:0">Your registration</h3>${regBadge(reg.status)}</div>
        <p class="muted" style="margin:.8rem 0">${reg.teamName ? html`Team <b>${reg.teamName}</b> · ` : ''}Slot #${reg.slotNo} as <b>${reg.ign}</b>${reg.status === 'pending' ? ' · An admin will review your entry shortly.' : ''}${reg.status === 'approved' ? ' · You are confirmed. Check the schedule below for room details.' : ''}${unpaid ? ' · Pay within 15 minutes or the slot is released.' : ''}</p>
        <div class="flex">
          ${unpaid && cap ? html`<button class="btn" data-act="pay" data-entry="${reg.entryId}">Pay ${inrAmt(t.entryFee)} (UPI / Card)</button>` : ''}
          ${unpaid && !cap ? html`<span class="muted small">Waiting for your captain to pay.</span>` : ''}
          ${cap && reg.paymentStatus !== 'paid' && st === 'registration_open' ? html`<button class="btn ghost" data-act="cancel" data-entry="${reg.entryId}">Cancel registration</button>` : ''}
          ${reg.paymentStatus === 'paid' ? html`<span class="badge ok">Paid</span><span class="muted small">Need a refund? <a href="#/support" style="text-decoration:underline">Contact support</a></span>` : ''}
        </div></div>`;
    } else if (st !== 'registration_open') body = html`<div class="card center"><h3>${st === 'upcoming' ? 'Registration opens soon' : 'Registration is closed'}</h3>${last ? html`<p class="muted">Your last entry: ${regBadge(last.status)} ${last.reviewNote ? `· ${last.reviewNote}` : ''}</p>` : ''}</div>`;
    else if (isFull(t)) body = html`<div class="card center"><h3>Tournament full</h3><p class="muted">All slots are taken. If someone cancels, a slot may open up again.</p></div>`;
    else if (t.gameVersion !== 'BOTH' && t.gameVersion !== p.gameVersion) body = html`<div class="card center"><h3>Wrong game version</h3><p class="muted">This tournament is for <b>${VERSION_LABEL[t.gameVersion]}</b>. Your profile says ${VERSION_LABEL[p.gameVersion]}. <a href="#/profile" style="text-decoration:underline">Update profile</a> if that is wrong.</p></div>`;
    else {
      const note = last ? html`<div class="card" style="margin-bottom:1rem;border-color:rgba(245,166,35,.4)"><span class="muted small">Previous entry: </span>${regBadge(last.status)} ${last.reviewNote ? html`<span class="muted small">· ${last.reviewNote}</span>` : ''}</div>` : '';
      body = t.teamSize === 1
        ? html`${note}<div class="card center"><h3>Ready to compete?</h3><p class="muted">Entry: <b>${inr(t.entryFee)}</b> · Playing as <b>${p.ign}</b> (UID ${p.ffUid})</p><button class="btn" data-act="register">${t.entryFee > 0 ? `Register · ${inrAmt(t.entryFee)}` : 'Register now · Free'}</button></div>`
        : html`${note}${teamBlock(t)}`;
    }
    keepInputs($('#action'), () => html`<div class="head"><h2>Register</h2></div>${body}`.s);
  }

  function roomBlock(m) {
    if (!state.user) return '';
    if (!approved()) return html`<p class="muted small" style="margin:.6rem 0 0">🔒 Room details are shown to approved players only.</p>`;
    const r = S.rooms[m.id];
    if (!r) return html`<p class="muted small" style="margin:.6rem 0 0">🔒 Room ID and password will appear here when released.</p>`;
    return html`<div class="room" style="margin-top:.7rem"><div class="small" style="color:#ff6b79;font-weight:700;letter-spacing:.08em;margin-bottom:.4rem">ROOM DETAILS</div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">
        <div><label>Room ID</label><div class="copy"><span>${r.roomId}</span><button class="btn sm dark" data-act="copy" data-v="${r.roomId}">Copy</button></div></div>
        <div><label>Password</label><div class="copy"><span>${r.password}</span><button class="btn sm dark" data-act="copy" data-v="${r.password}">Copy</button></div></div>
      </div><p class="hint">Do not share these with anyone outside your team.</p></div>`;
  }

  function renderSchedule() {
    const rows = [...S.matches].sort((a, b) => a.order - b.order);
    $('#schedule').innerHTML = html`<div class="head"><h2>Match schedule</h2></div>${rows.length ? html`<div class="stack">${rows.map((m) => html`<div class="card">
      <div class="flex between"><div><h3 style="margin:0">${m.name}</h3><div class="muted small">${fmtDate(m.scheduledAt)}${m.map ? ` · ${m.map}` : ''}${m.status === 'scheduled' && timeLeft(m.scheduledAt) ? ` · starts in ${timeLeft(m.scheduledAt)}` : ''}</div></div>
        <div class="flex">${m.status === 'live' ? html`<span class="badge live">● Live</span>` : m.status === 'completed' ? html`<span class="badge ok">Completed</span><a class="btn sm ghost" href="#/results/${id}">Results</a>` : m.status === 'cancelled' ? html`<span class="badge red">Cancelled</span>` : html`<span class="badge warn">Scheduled</span>`}</div></div>
      ${m.status === 'completed' || m.status === 'cancelled' ? '' : roomBlock(m)}</div>`)}</div>` : html`<div class="empty"><b>Schedule coming soon</b>Match times will appear here as soon as they are announced.</div>`}`.s;
  }

  function renderLb() {
    const rows = (S.lb?.rows || []).slice(0, 10);
    $('#lb').innerHTML = rows.length ? html`<div class="head"><h2>Leaderboard</h2><a class="muted small" href="#/results/${id}">Full results →</a></div>
      <div class="tablewrap"><table><thead><tr><th>#</th><th>${S.t?.teamSize > 1 ? 'Team' : 'Player'}</th><th class="num">Pts</th><th class="num">Kills</th><th class="num">Wins</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td><span class="rank r${r.rank}">${r.rank}</span></td><td>${r.name}</td><td class="num"><b>${r.points}</b></td><td class="num">${r.kills}</td><td class="num">${r.wins}</td></tr>`)}</tbody></table></div>` .s : '';
  }
  const drawAll = () => { renderInfo(); if (S.t) { renderAction(); renderSchedule(); renderLb(); } };

  // ---------- realtime data ----------
  unsubs.push(onSnapshot(doc(db, 'tournaments', id), (s) => { S.t = s.exists() ? { id: s.id, ...s.data() } : null; drawAll(); }, () => { S.t = null; drawAll(); }));
  unsubs.push(watchQuery(query(collection(db, 'matches'), where('tournamentId', '==', id)), (l) => { S.matches = l; if (S.t) renderSchedule(); watchRooms(); }));
  unsubs.push(onSnapshot(doc(db, 'leaderboards', id), (s) => { S.lb = s.exists() ? s.data() : null; if (S.t) renderLb(); }, () => {}));

  let sessionUnsubs = [];
  function bindUser() {
    sessionUnsubs.forEach((u) => u()); sessionUnsubs = []; S.regs = []; S.teams = []; S.rooms = {};
    if (!state.user) { drawAll(); return; }
    const me = state.user.uid;
    sessionUnsubs.push(watchQuery(query(collection(db, 'registrations'), where('uid', '==', me), where('tournamentId', '==', id)), (l) => { S.regs = l; watchRooms(); if (S.t) { renderAction(); renderSchedule(); } }));
    sessionUnsubs.push(watchQuery(query(collection(db, 'teams'), where('memberUids', 'array-contains', me)), (l) => { S.teams = l; if (S.t) renderAction(); }));
  }

  // Room credentials: only readable by approved players once released (enforced by Firestore rules).
  let roomUnsub = null; let roomKey = '';
  function watchRooms() {
    const key = `${approved()}|${S.matches.map((m) => m.id).join(',')}`;
    if (key === roomKey) return; roomKey = key;
    roomUnsub?.(); roomUnsub = null; clearInterval(roomPoll); roomPoll = null;
    if (!approved() || !S.matches.length) { S.rooms = {}; if (S.t) renderSchedule(); return; }
    const fallbackPoll = () => {
      if (roomPoll) return;
      const run = async () => {
        const next = {};
        await Promise.all(S.matches.map(async (m) => { try { const d = await getDoc(doc(db, 'matchRooms', m.id)); if (d.exists() && d.data().released) next[m.id] = d.data(); } catch { /* not released / not allowed */ } }));
        S.rooms = next; renderSchedule();
      };
      run(); roomPoll = setInterval(run, 15000);
    };
    roomUnsub = onSnapshot(query(collection(db, 'matchRooms'), where('tournamentId', '==', id), where('released', '==', true)),
      (s) => { S.rooms = Object.fromEntries(s.docs.map((d) => [d.id, d.data()])); renderSchedule(); },
      () => fallbackPoll());
  }

  const unsubStore = subscribe((s) => { if (s.user?.uid !== lastUid) { lastUid = s.user?.uid; bindUser(); } else if (S.t) renderAction(); });
  lastUid = state.user?.uid; bindUser();
  tick = setInterval(() => { if (S.t) { renderInfo(); } }, 30000);

  // ---------- actions ----------
  const onClick = async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const act = b.dataset.act; const t = S.t;
    if (act === 'copy') { copyText(b.dataset.v); return; }
    if (act === 'create-team') {
      const name = $('#team-name').value.trim();
      if (name.length < 2) { toast('Enter a team name (at least 2 characters).'); return; }
      await busy(b, async () => { await api.createTeam(id, name); toast('Team created! Share the invite code with your teammates.', 'ok'); });
    } else if (act === 'join-team') {
      const code = $('#join-code').value.trim().toUpperCase();
      if (code.length !== 6) { toast('Invite codes are 6 characters.'); return; }
      await busy(b, async () => {
        const r = await api.joinTeam(code);
        if (r.tournamentId !== id) { toast('That code belongs to a different tournament. Opening it for you.', 'ok'); location.hash = `#/tournament/${r.tournamentId}`; return; }
        toast('You joined the team!', 'ok');
      });
    } else if (act === 'leave-team') {
      const ok = await confirmModal({ title: 'Leave team?', body: 'If you are the captain, the team will be disbanded for everyone.', confirmText: 'Yes, leave', danger: true });
      if (ok) await busy(b, async () => { await api.leaveTeam(b.dataset.team); toast('Done', 'ok'); });
    } else if (act === 'register') {
      const ok = t.entryFee > 0 ? await confirmModal({ title: 'Confirm registration', body: `Entry fee is ${inrAmt(t.entryFee)}. Your slot is held for 15 minutes while you pay.`, confirmText: 'Continue' }) : true;
      if (ok) await busy(b, async () => {
        const r = await api.register(id, b.dataset.team || null);
        toast(r.requiresPayment ? 'Slot reserved. Complete the payment to confirm.' : r.status === 'approved' ? 'Registered and approved!' : 'Registered! Waiting for approval.', 'ok');
      });
    } else if (act === 'cancel') {
      const ok = await confirmModal({ title: 'Cancel registration?', body: 'Your slot will be released.', confirmText: 'Cancel registration', danger: true });
      if (ok) await busy(b, async () => { await api.cancelRegistration(id, b.dataset.entry); toast('Registration cancelled', 'ok'); });
    } else if (act === 'pay') {
      await busy(b, async () => {
        const o = await api.createPaymentOrder(id, b.dataset.entry);
        await loadRazorpay();
        const rz = new window.Razorpay({
          key: o.keyId, amount: o.amount, currency: o.currency, order_id: o.orderId, name: 'FF Trainers', description: o.title, image: `${location.origin}/assets/icon-192.png`,
          prefill: { name: state.profile?.fullName || '', email: state.profile?.email || '' }, theme: { color: '#F00016' },
          handler: async (resp) => {
            try { await api.verifyPayment({ orderId: resp.razorpay_order_id, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature }); toast('Payment received. You are in!', 'ok'); }
            catch { toast('Payment received. Confirmation may take a minute; it will update here automatically.', 'ok'); }
          },
        });
        rz.on('payment.failed', (r) => toast(r.error?.description || 'Payment failed. You can try again.'));
        rz.open();
      });
    }
  };
  root.addEventListener('click', onClick);

  return () => { root.removeEventListener('click', onClick); unsubs.forEach((u) => u()); sessionUnsubs.forEach((u) => u()); roomUnsub?.(); unsubStore(); clearInterval(roomPoll); clearInterval(tick); };
}
