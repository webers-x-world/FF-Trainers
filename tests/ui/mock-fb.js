// In-memory stand-in for the Firebase web SDK, used ONLY by tests/ui/smoke.js.
// It exercises the page code (rendering, routing, realtime updates, button flows). It does NOT test security rules or server logic.
class MockTs { constructor(ms) { this.ms = ms; } toMillis() { return this.ms; } toDate() { return new Date(this.ms); } }
const revive = (v) => (v && typeof v === 'object' ? (v.$ts !== undefined ? new MockTs(v.$ts) : Array.isArray(v) ? v.map(revive) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]))) : v);
const store = revive(window.__SEED || {});
window.__store = store; window.__calls = [];
const listeners = new Set();
const fire = () => listeners.forEach((f) => f());
const col = (n) => (store[n] = store[n] || {});
let autoId = 1000;

export const initializeApp = () => ({});
export const getAuth = () => ({});
export const getFirestore = () => ({});
export const getFunctions = () => ({});
export const connectAuthEmulator = () => {}; export const connectFirestoreEmulator = () => {}; export const connectFunctionsEmulator = () => {};

// ---- auth ----
let user = window.__START_USER || null; const authCbs = [];
export class GoogleAuthProvider { setCustomParameters() {} }
export const onAuthStateChanged = (a, cb) => { authCbs.push(cb); setTimeout(() => cb(user), 0); return () => {}; };
export const signInWithPopup = async () => { user = window.__LOGIN_USER; authCbs.forEach((c) => c(user)); };
export const signInWithRedirect = signInWithPopup;
export const signOut = async () => { user = null; authCbs.forEach((c) => c(null)); };

// ---- firestore ----
export const collection = (db, name) => ({ t: 'col', name });
export const doc = (db, c, id) => ({ t: 'doc', col: c, id });
export const where = (f, op, v) => ({ k: 'where', f, op, v });
export const orderBy = (f, d = 'asc') => ({ k: 'order', f, d });
export const limit = (n) => ({ k: 'limit', n });
export const query = (c, ...cons) => ({ t: 'q', name: c.name, cons });
const snapDoc = (id, d) => ({ id, exists: () => !!d, data: () => d });
function run(q) {
  let rows = Object.entries(col(q.name)).map(([id, d]) => ({ id, d }));
  for (const c of q.cons) {
    if (c.k === 'where') rows = rows.filter(({ d }) => (c.op === '==' ? d[c.f] === c.v : c.op === 'array-contains' ? Array.isArray(d[c.f]) && d[c.f].includes(c.v) : false));
  }
  for (const c of q.cons.filter((x) => x.k === 'order')) {
    rows.sort((a, b) => { const x = a.d[c.f]?.toMillis?.() ?? a.d[c.f]; const y = b.d[c.f]?.toMillis?.() ?? b.d[c.f]; return (x > y ? 1 : x < y ? -1 : 0) * (c.d === 'desc' ? -1 : 1); });
  }
  const lim = q.cons.find((x) => x.k === 'limit'); if (lim) rows = rows.slice(0, lim.n);
  const docs = rows.map(({ id, d }) => snapDoc(id, d));
  return { docs, size: docs.length, empty: !docs.length };
}
const evalRef = (ref) => (ref.t === 'doc' ? snapDoc(ref.id, col(ref.col)[ref.id]) : ref.t === 'col' ? run({ name: ref.name, cons: [] }) : run(ref));
// Emulates ONE real rule so the UI path is exercised: unpublished tournaments are unreadable by players.
const denied = (ref) => ref.t === 'doc' && ref.col === 'tournaments' && !(col('tournaments')[ref.id]?.published === true);
export const onSnapshot = (ref, next, err) => {
  if (denied(ref)) { setTimeout(() => err && err(Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' })), 0); return () => {}; }
  const f = () => next(evalRef(ref)); listeners.add(f); setTimeout(f, 0); return () => listeners.delete(f);
};
export const getDoc = async (ref) => { const d = col(ref.col)[ref.id]; if (!d) throw Object.assign(new Error('denied'), { code: 'permission-denied' }); return snapDoc(ref.id, d); };
export const getDocs = async (ref) => evalRef(ref);
export const updateDoc = async (ref, patch) => { Object.assign(col(ref.col)[ref.id], patch); fire(); };
export const writeBatch = () => { const ops = []; return { update: (r, p) => ops.push([r, p]), commit: async () => { ops.forEach(([r, p]) => Object.assign(col(r.col)[r.id], p)); fire(); } }; };

// ---- functions (UI-level behaviour only) ----
const now = () => new MockTs(Date.now());
const handlers = {
  syncAccess: async () => { const u = user; if (!col('users')[u.uid]) col('users')[u.uid] = { email: u.email, fullName: u.displayName, photoURL: '', ffUid: '', ign: '', gameVersion: '', profileComplete: false, createdAt: now() }; fire(); return { role: null, permissions: [] }; },
  upsertProfile: async (d) => { Object.assign(col('users')[user.uid], d, { profileComplete: true }); fire(); return { ok: true }; },
  createTeam: async ({ tournamentId, name }) => { const id = `team${autoId++}`; const u = col('users')[user.uid]; col('teams')[id] = { tournamentId, name, captainUid: user.uid, inviteCode: 'ABC234', registered: false, memberUids: [user.uid], members: [{ uid: user.uid, ign: u.ign, ffUid: u.ffUid }] }; fire(); return { teamId: id, inviteCode: 'ABC234' }; },
  registerForTournament: async ({ tournamentId, teamId }) => {
    const t = col('tournaments')[tournamentId]; const u = col('users')[user.uid]; const entryId = teamId || `solo_${user.uid}`;
    col('registrations')[`${tournamentId}_${user.uid}`] = { tournamentId, tournamentTitle: t.title, mode: t.mode, uid: user.uid, entryId, teamId: teamId || null, teamName: teamId ? col('teams')[teamId].name : null, isCaptain: true, ign: u.ign, status: t.entryFee > 0 ? 'pending_payment' : 'pending', paymentStatus: t.entryFee > 0 ? 'unpaid' : 'free', amount: t.entryFee, slotNo: 1, createdAt: now() };
    t.filledSlots += 1; fire(); return { entryId, status: 'pending', requiresPayment: t.entryFee > 0 };
  },
  createSupportTicket: async (d) => { col('supportTickets')[`tk${autoId++}`] = { uid: user.uid, ...d, status: 'open', createdAt: now() }; fire(); return { id: 'x' }; },
};
export const httpsCallable = (fns, name) => async (data) => {
  window.__calls.push({ name, data });
  if (!handlers[name]) return { data: { ok: true } };
  return { data: await handlers[name](data || {}) };
};
