// Firebase WEB config. These values are PUBLIC by design (they identify the project, they are not secrets).
// Security comes from Firestore rules + server-side Cloud Functions, never from hiding this file.
// Get them from: Firebase Console -> Project settings -> Your apps -> Web app -> SDK setup.
export const firebaseConfig = {
  apiKey: 'REPLACE_ME',
  authDomain: 'REPLACE_ME.firebaseapp.com',
  projectId: 'REPLACE_ME',
  storageBucket: 'REPLACE_ME.appspot.com',
  messagingSenderId: 'REPLACE_ME',
  appId: 'REPLACE_ME',
};
export const FUNCTIONS_REGION = 'asia-south1';
export const CONFIGURED = !Object.values(firebaseConfig).some((v) => String(v).includes('REPLACE_ME'));
// Open http://localhost:5000/?emulators to talk to the local Firebase emulators.
export const USE_EMULATORS = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('emulators');
