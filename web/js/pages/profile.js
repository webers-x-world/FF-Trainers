import { auth, signOut } from '../firebase.js';
import { state, subscribe } from '../store.js';
import { api } from '../api.js';
import { html, raw, busy, toast, fmtDate } from '../ui.js';

export default function profile(root) {
  let rendered = false;
  function draw() {
    const p = state.profile; const u = state.user;
    if (!p) { root.innerHTML = '<div class="skel"></div>'; return; }
    if (rendered) return; rendered = true; // render once so we never wipe what the user is typing
    root.innerHTML = html`<div class="pagehead"><h1>Player profile</h1><p>${p.profileComplete ? 'Keep these details accurate. Admins use them to verify your entries.' : 'Complete your profile to register for tournaments.'}</p></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start">
      <form class="card pad-lg" id="f" novalidate>
        <div class="flex" style="margin-bottom:1.2rem"><img class="avatar" style="width:56px;height:56px" src="${p.photoURL || u.photoURL || '/assets/favicon.png'}" alt="" referrerpolicy="no-referrer"><div><b>${p.email}</b><div class="muted small">Signed in with Google${p.createdAt ? ` · Joined ${fmtDate(p.createdAt, false)}` : ''}</div></div></div>
        <div class="field"><label for="fullName">Full name</label><input id="fullName" name="fullName" value="${p.fullName || ''}" required minlength="2" maxlength="80" autocomplete="name"></div>
        <div class="field"><label for="email">Email</label><input id="email" value="${p.email}" readonly aria-describedby="eh"><div class="hint" id="eh">Linked to your Google account. It cannot be changed here.</div></div>
        <div class="row two">
          <div class="field"><label for="ffUid">Free Fire UID</label><input id="ffUid" name="ffUid" value="${p.ffUid || ''}" required inputmode="numeric" pattern="[0-9]{8,12}" maxlength="12" placeholder="e.g. 1234567890"><div class="hint">8 to 12 digits. Find it on your Free Fire profile.</div></div>
          <div class="field"><label for="ign">In-game name</label><input id="ign" name="ign" value="${p.ign || ''}" required minlength="2" maxlength="40" placeholder="Exactly as in the game"></div>
        </div>
        <div class="field"><label for="gameVersion">Game version</label><select id="gameVersion" name="gameVersion" required>
          <option value="" ${p.gameVersion ? '' : raw('selected')} disabled>Select…</option>
          <option value="FF" ${p.gameVersion === 'FF' ? raw('selected') : ''}>Free Fire</option>
          <option value="FF_MAX" ${p.gameVersion === 'FF_MAX' ? raw('selected') : ''}>Free Fire MAX</option></select></div>
        <button class="btn block" type="submit">Save profile</button>
        <p class="hint" style="margin-top:.8rem">Your Free Fire UID must be unique to your account. It cannot be changed while you have active registrations.</p>
      </form>
      <div class="card"><h3>Account</h3><p class="muted small">Logging out only affects this device.</p><button class="btn ghost" id="out">Log out</button></div>
    </div>`.s;

    root.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const v = (id) => root.querySelector(`#${id}`).value.trim();
      const data = { fullName: v('fullName'), ffUid: v('ffUid'), ign: v('ign'), gameVersion: v('gameVersion') };
      if (data.fullName.length < 2) return toast('Enter your full name.');
      if (!/^\d{8,12}$/.test(data.ffUid)) return toast('Free Fire UID must be 8 to 12 digits.');
      if (data.ign.length < 2) return toast('Enter your in-game name.');
      if (!data.gameVersion) return toast('Select your game version.');
      return busy(e.submitter || root.querySelector('button[type=submit]'), async () => {
        const wasIncomplete = !state.profile.profileComplete;
        await api.upsertProfile(data); toast('Profile saved', 'ok');
        if (wasIncomplete) location.hash = '#/dashboard';
      });
    };
    root.querySelector('#out').onclick = async () => { await signOut(auth); location.hash = '#/'; };
  }
  draw();
  return subscribe(() => { if (!rendered) draw(); });
}
