// Global session state + realtime listeners that every page can rely on.
import { auth, db, onAuthStateChanged, doc, collection, query, where, onSnapshot, signOut } from './firebase.js';
import { api } from './api.js';
import { toast } from './ui.js';
import { CONFIGURED } from './firebase-config.js';

export const state = { ready: false, user: null, profile: null, settings: {}, unread: 0 };
const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function set(patch) { Object.assign(state, patch); listeners.forEach((fn) => fn(state)); }

let unsubs = [];
const stopAll = () => { unsubs.forEach((u) => u()); unsubs = []; };

export function initSession() {
  if (!CONFIGURED) { set({ ready: true }); return; }

  // Public settings (support links, paymentsEnabled flag) - readable by everyone.
  onSnapshot(doc(db, 'settings', 'public'), (s) => set({ settings: s.exists() ? s.data() : {} }), () => {});

  onAuthStateChanged(auth, async (user) => {
    stopAll();
    if (!user) { set({ user: null, profile: null, unread: 0, ready: true }); return; }
    set({ user });
    try {
      await api.syncAccess(); // creates users/{uid}; admin roles are resolved server-side only
    } catch (e) {
      if (e.code === 'permission-denied') { toast(e.message); await signOut(auth); return; }
      toast('Could not finish sign-in setup. Some features may not work.');
    }
    unsubs.push(onSnapshot(doc(db, 'users', user.uid), (s) => set({ profile: s.exists() ? { id: s.id, ...s.data() } : null, ready: true }), () => set({ ready: true })));
    unsubs.push(onSnapshot(query(collection(db, 'notifications'), where('uid', '==', user.uid), where('read', '==', false)), (s) => set({ unread: s.size }), () => {}));
  });
}
