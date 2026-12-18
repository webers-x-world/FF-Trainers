import { auth, GoogleAuthProvider, signInWithPopup, signInWithRedirect } from '../firebase.js';
import { CONFIGURED } from '../firebase-config.js';
import { state, subscribe } from '../store.js';
import { html, icon, busy, toast } from '../ui.js';

export default function login(root, { query }) {
  const next = query.get('next') && query.get('next').startsWith('/') ? query.get('next') : '/dashboard';
  const go = () => { location.replace(`#${next}`); };
  if (state.user) { go(); return; }

  root.innerHTML = html`<section class="login card pad-lg">
    <img src="/assets/logo.png" alt="FF Trainers" width="120" height="120">
    <h1 style="font-size:2rem">Login / Sign up</h1>
    <p class="muted">New here? Signing in with Google creates your player account automatically.</p>
    <button class="btn google block" id="g">${icon('google')} Continue with Google</button>
    <p class="hint" style="margin-top:1rem">We only receive your name, email and photo from Google. Signing in never gives access to any admin tools. By continuing you accept our <a href="#/terms" style="text-decoration:underline">Terms</a> and <a href="#/privacy" style="text-decoration:underline">Privacy Policy</a>.</p>
  </section>`.s;

  root.querySelector('#g').onclick = (e) => busy(e.currentTarget, async () => {
    if (!CONFIGURED) { toast('Firebase is not configured yet. See docs/DEPLOY.md.'); return; }
    const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
    try { await signInWithPopup(auth, provider); } catch (err) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(err.code)) { await signInWithRedirect(auth, provider); return; }
      if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(err.code)) return;
      if (err.code === 'auth/unauthorized-domain') { toast('This domain is not authorised in Firebase Auth. Add it under Authentication > Settings > Authorised domains.'); return; }
      throw new Error('Google sign-in failed. Please try again.');
    }
  });

  return subscribe((s) => { if (s.user) go(); });
}
