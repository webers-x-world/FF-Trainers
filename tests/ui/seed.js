const H = 3600e3; const now = Date.now();
const ts = (ms) => ({ $ts: ms });
const T = (o) => ({ published: true, status: 'registration_open', gameVersion: 'BOTH', entryFee: 0, prizePool: 0, filledSlots: 0, slotCounter: 0, maxSlots: 12, autoApprove: false, description: '', rules: '', map: '', bannerUrl: '', startsAt: ts(now + 5 * H), registrationClosesAt: ts(now + 3 * H), ...o });
module.exports = {
  settings: { public: { paymentsEnabled: true, supportEmail: 'help@example.com', whatsappUrl: 'https://chat.whatsapp.com/x' } },
  tournaments: {
    brSolo: T({ title: 'Sunday Solo Showdown', game: 'BR', mode: 'solo', teamSize: 1, maxSlots: 48, filledSlots: 20, prizePool: 1000, prizeDescription: '1st ₹500, 2nd ₹300, 3rd ₹200', description: 'Weekly solo grind.', rules: 'No hacks.\nNo teaming.', map: 'Bermuda' }),
    brSquad: T({ title: 'Squad Wars <b>XSS</b>', game: 'BR', mode: 'squad', teamSize: 4, gameVersion: 'FF_MAX', entryFee: 80, prizePool: 2000 }),
    csDuo: T({ title: 'CS 2v2 Night', game: 'CS', mode: 'cs2v2', teamSize: 2 }),
    done: T({ title: 'Finished Cup', game: 'BR', mode: 'solo', teamSize: 1, status: 'completed', filledSlots: 2 }),
    secret: T({ title: 'Hidden Draft', game: 'BR', mode: 'solo', teamSize: 1, published: false, status: 'draft' }),
  },
  matches: {
    m1: { tournamentId: 'done', name: 'Match 1', order: 1, scheduledAt: ts(now - 20 * H), status: 'completed', map: 'Bermuda' },
    r1: { tournamentId: 'brSolo', name: 'Round 1', order: 1, scheduledAt: ts(now + 6 * H), status: 'scheduled', map: 'Bermuda' },
  },
  matchResults: { m1: { tournamentId: 'done', matchId: 'm1', matchName: 'Match 1', publishedAt: ts(now - 19 * H), entries: [
    { entryId: 'solo_p1', name: 'AlphaKing', placement: 1, kills: 7, autoPoints: 19, members: [] }, { entryId: 'solo_p2', name: 'BetaBoss', placement: 2, kills: 3, autoPoints: 12, members: [] } ] } },
  leaderboards: { done: { tournamentId: 'done', tournamentTitle: 'Finished Cup', game: 'BR', mode: 'solo', matchesPlayed: 1, updatedAt: ts(now - 19 * H), rows: [
    { rank: 1, entryId: 'solo_p1', name: 'AlphaKing', points: 19, kills: 7, wins: 1, matches: 1, members: [{ uid: 'p1', ign: 'AlphaKing' }] }, { rank: 2, entryId: 'solo_p2', name: 'BetaBoss', points: 12, kills: 3, wins: 0, matches: 1, members: [] } ] } },
  globalLeaderboard: { current: { rows: [{ rank: 1, uid: 'p1', ign: 'AlphaKing', points: 19, kills: 7, wins: 1, matches: 1, tournaments: 1 }, { rank: 2, uid: 'u1', ign: 'Rahul', points: 12, kills: 3, wins: 0, matches: 1, tournaments: 1 }] } },
  announcements: { a1: { title: 'Welcome to FF Trainers', body: 'Registrations are open!', pinned: true, createdAt: ts(now - H) } },
  users: {}, registrations: {}, teams: {}, notifications: {}, payments: {}, supportTickets: {}, matchRooms: {},
};
