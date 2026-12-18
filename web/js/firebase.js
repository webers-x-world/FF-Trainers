import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  getFirestore, collection, doc, query, where, orderBy, limit, onSnapshot, getDoc, getDocs, updateDoc, writeBatch, connectFirestoreEmulator,
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js';
import { firebaseConfig, FUNCTIONS_REGION, USE_EMULATORS, CONFIGURED } from './firebase-config.js';

// When not configured we still boot the UI (so the setup banner shows) using a harmless placeholder project.
const app = initializeApp(CONFIGURED ? firebaseConfig : { apiKey: 'x', projectId: 'demo-unconfigured', appId: 'x' });
export const auth = getAuth(app);
export const db = getFirestore(app);
export const fns = getFunctions(app, FUNCTIONS_REGION);

if (USE_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
}

export {
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged,
  collection, doc, query, where, orderBy, limit, onSnapshot, getDoc, getDocs, updateDoc, writeBatch, httpsCallable,
};
