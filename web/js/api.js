// Thin wrapper over the PLAYER callable Cloud Functions. See docs/CONTROLLER_API.md for the admin set.
import { fns, httpsCallable } from './firebase.js';

const FRIENDLY = {
  unauthenticated: 'Please sign in first.',
  'permission-denied': 'You are not allowed to do that.',
  unavailable: 'Service is temporarily unavailable. Please try again.',
  'deadline-exceeded': 'The request timed out. Please try again.',
  internal: 'Something went wrong on our side. Please try again.',
};

export async function call(name, data = {}) {
  try {
    const res = await httpsCallable(fns, name)(data);
    return res.data;
  } catch (e) {
    const code = String(e.code || '').replace('functions/', '');
    const err = new Error(e.message && !/^(internal|unavailable)$/i.test(e.message) ? e.message : (FRIENDLY[code] || 'Request failed.'));
    err.code = code;
    throw err;
  }
}

export const api = {
  syncAccess: () => call('syncAccess'),
  upsertProfile: (p) => call('upsertProfile', p),
  createTeam: (tournamentId, name) => call('createTeam', { tournamentId, name }),
  joinTeam: (inviteCode) => call('joinTeam', { inviteCode }),
  leaveTeam: (teamId) => call('leaveTeam', { teamId }),
  register: (tournamentId, teamId) => call('registerForTournament', { tournamentId, teamId }),
  cancelRegistration: (tournamentId, entryId) => call('cancelRegistration', { tournamentId, entryId }),
  createPaymentOrder: (tournamentId, entryId) => call('createPaymentOrder', { tournamentId, entryId }),
  verifyPayment: (p) => call('verifyPayment', p),
  createTicket: (p) => call('createSupportTicket', p),
};
