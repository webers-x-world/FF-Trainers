# FF Trainers – Controller API (v1 contract)

The Controller is a **separate app that uses the same Firebase project** as the Player Website. It needs no new backend and no database changes.
Everything the Controller does is either a **callable Cloud Function** (writes) or a **Firestore realtime read** (lists/dashboards).
The Player Website listens to the same collections, so every Controller change appears there instantly.

> Contract stability: function names, argument names and response shapes below are **v1 and must not be changed in place**. Add new optional fields or new functions instead.

## 1. Connecting

1. Use the same Firebase web config as the Player Website (Firebase JS SDK v11, region `asia-south1`).
2. Sign in with **Google** (`signInWithPopup(auth, new GoogleAuthProvider())`).
3. Call `syncAccess` right after sign-in. It returns `{ role, permissions, profileComplete }`.
   - `role: null` → this Google account has **no Controller access**: show "Access denied" and sign out.
   - The Controller must still treat the server as the authority: UI hiding is cosmetic; every function re-checks permission.
4. After the *first* `syncAccess` that returns `claimsChanged: true`, call `auth.currentUser.getIdToken(true)` once (optional; claims are only a UX hint).
5. Add the Controller's domain under **Firebase Console → Authentication → Settings → Authorized domains**.

```js
import { getFunctions, httpsCallable } from 'firebase/functions';
const fns = getFunctions(app, 'asia-south1');
const call = (name, data) => httpsCallable(fns, name)(data).then((r) => r.data);

const me = await call('syncAccess');             // { role, permissions, ... }
if (!me.role) throw new Error('No Controller access');
const { tournamentId } = await call('saveTournament', { title: 'Sunday Squad Cup', mode: 'squad', gameVersion: 'BOTH',
  maxSlots: 12, startsAt: '2027-01-10T14:00:00+05:30', registrationClosesAt: '2027-01-10T12:00:00+05:30', entryFee: 0, prizePool: 1000 });
```

### Errors
All functions throw Firebase `HttpsError`: `error.code` ∈ `unauthenticated`, `permission-denied`, `invalid-argument`, `not-found`, `already-exists`, `failed-precondition`, `resource-exhausted`, `internal`. `error.message` is safe to show to the admin.

## 2. Roles & permissions

| permission | owner | admin | moderator | support |
|---|:-:|:-:|:-:|:-:|
| tournaments.write | ✅ | ✅ | | |
| tournaments.delete | ✅ | ✅ | | |
| matches.write | ✅ | ✅ | ✅ | |
| rooms.manage | ✅ | ✅ | ✅ | |
| registrations.review | ✅ | ✅ | ✅ | ✅ |
| results.publish | ✅ | ✅ | ✅ | |
| leaderboards.manage | ✅ | ✅ | | |
| announcements.send | ✅ | ✅ | ✅ | |
| payments.view | ✅ | ✅ | | ✅ |
| payments.settings | ✅ | | | |
| audit.view | ✅ | ✅ | | |
| admins.manage | ✅ | | | |

`syncAccess` returns the caller's exact permission list. **Only the owner** (the Google account equal to the server's `OWNER_EMAIL`) can invite/change/remove admins and ban users. Nobody can grant `owner`.

## 3. Realtime reads (Firestore, for dashboards)

Staff (any active role) may read these directly with `onSnapshot` – this is how "every registration automatically appears in the Controller":

| need | query |
|---|---|
| All tournaments (incl. drafts) | `collection('tournaments')` (+ `orderBy('createdAt','desc')`) |
| Registrations of a tournament | `where('tournamentId','==',tid)` on `registrations` (index: `tournamentId`,`createdAt`). Group rows by `entryId` for teams. |
| Pending review | `where('status','==','pending')` |
| Matches of a tournament | `where('tournamentId','==',tid)` on `matches` |
| Room credentials | `doc('matchRooms', matchId)` (owner/admin/moderator) |
| Results / leaderboard | `matchResults` (`tournamentId`), `leaderboards/{tid}`, `globalLeaderboard/current` |
| Payments | `collection('payments')` (owner/admin/support) |
| Support tickets | `collection('supportTickets')` |
| Users | `collection('users')` |
| Audit log | `collection('auditLogs')` + `orderBy('createdAt','desc')` (owner/admin) |
| Admins / invites | use `listAdmins` (owner only) |

Direct Firestore **writes are always denied** by `firestore.rules`; use the functions below.

## 4. Callable functions

Dates are ISO-8601 strings (`2027-01-10T14:00:00+05:30`). Every mutation writes an `auditLogs` entry.
All return `{ ok: true }` unless stated.

### Access management — `admins.manage` (owner)
| function | request | response / notes |
|---|---|---|
| `listAdmins` | `{}` | `{ admins:[{uid,email,role,active}], invites:[{email,role}] }` |
| `inviteAdmin` | `{ email, role: 'admin'\|'moderator'\|'support' }` | Allowlists the Google email. Role applies on that account's next sign-in (immediately if it already exists). |
| `setAdminRole` | `{ uid, role }` | cannot touch the owner |
| `removeAdmin` | `{ uid }` **or** `{ email }` (revoke pending invite) | cannot remove owner |
| `setUserBan` | `{ uid, banned: bool }` | refuses admins; banned users cannot call player APIs |

### Tournaments
| function | permission | request | response |
|---|---|---|---|
| `saveTournament` | tournaments.write | **create:** `{ title, mode, gameVersion, maxSlots, startsAt, registrationClosesAt, entryFee?, prizePool?, prizeDescription?, description?, rules?, map?, bannerUrl?, autoApprove?, scoring?, published?, status? }` · **update:** same fields **plus** `tournamentId`, all optional | `{ tournamentId }` |
| `setTournamentStatus` | tournaments.write | `{ tournamentId, status, published? }` | – |
| `deleteTournament` | tournaments.delete | `{ tournamentId }` | cascades matches/registrations/teams/rooms/results. **Refused if any paid entry exists** (cancel instead). |

Notes
- `mode` ∈ `solo duo squad cs1v1 cs2v2 cs4v4`; `game`/`teamSize` are derived. `gameVersion` ∈ `FF FF_MAX BOTH`.
- New tournaments start as `status:'draft', published:false`. **Publish** = `setTournamentStatus({ status:'registration_open', published:true })` (or `upcoming`).
- `mode` and `entryFee` can't change once players registered; `maxSlots` can't go below `filledSlots`.
- Opening a **paid** tournament requires `settings/public.paymentsEnabled == true`.
- `scoring`: `{ placement:[12,9,8,…], perKill:1 }`.
- Cancelling (`status:'cancelled'`) notifies all participants.

### Matches & rooms
| function | permission | request | notes |
|---|---|---|---|
| `saveMatch` | matches.write | `{ tournamentId, matchId?, name, order, scheduledAt, map?, status? }` → `{ matchId }` | changing `scheduledAt` notifies approved players |
| `deleteMatch` | matches.write | `{ matchId }` | also removes its room + results and rebuilds the leaderboard |
| `setRoomCredentials` | rooms.manage | `{ matchId, roomId, password, release?: bool }` | `release:true` makes it visible to **approved** players and sends a notification (once). Save without release to stage credentials. |
| `hideRoomCredentials` | rooms.manage | `{ matchId }` | un-release |

### Registrations — registrations.review
| function | request | notes |
|---|---|---|
| `reviewRegistration` | `{ tournamentId, entryId, decision: 'approved'\|'rejected', note? }` | applies to the whole entry (whole team). Rejecting frees the slot. Notifies players. Unpaid (`pending_payment`) entries cannot be reviewed. |
| `replySupportTicket` | `{ ticketId, reply, status?: 'open'\|'answered'\|'closed' }` | notifies the player |

### Results & leaderboards
| function | permission | request | notes |
|---|---|---|---|
| `publishResults` | results.publish | `{ matchId, entries:[{ entryId, placement, kills, points? }] }` | `entryId` must be an **approved** entry (`solo_{uid}` or team id). Names/members are resolved server-side. Re-publishing overwrites. Marks match `completed`, rebuilds leaderboards, notifies players. |
| `deleteResults` | results.publish | `{ matchId }` | |
| `adjustLeaderboard` | leaderboards.manage | `{ tournamentId, adjustments:{ [entryId]: ±int } }` | penalties/bonuses; replaces the previous adjustments map |
| `recomputeLeaderboard` | leaderboards.manage | `{ tournamentId }` | use after editing `scoring` |

### Announcements & settings
| function | permission | request |
|---|---|---|
| `sendAnnouncement` | announcements.send | `{ title, body, tournamentId?, pinned? }` → `{ announcementId }` (with `tournamentId` also pushes a notification to its participants; otherwise shown on the Home page) |
| `deleteAnnouncement` | announcements.send | `{ announcementId }` |
| `updateSettings` | payments.settings (owner) | `{ paymentsEnabled?, supportEmail?, whatsappUrl?, instagramUrl? }` |
| `markPaymentRefunded` | payments.settings (owner) | `{ orderId, note? }` – after you refunded in the Razorpay dashboard |

## 5. Typical Controller flows

**Run a tournament**
1. `saveTournament` (draft) → `saveMatch` ×N → `setTournamentStatus({status:'registration_open', published:true})`.
2. Watch `registrations` (realtime). `reviewRegistration` per `entryId`.
3. Before a match: `setRoomCredentials({matchId, roomId, password, release:true})`.
4. After: `publishResults` → leaderboard updates itself. Optionally `adjustLeaderboard`.
5. `setTournamentStatus({status:'completed'})`.

**Add a staff member (owner)**: `inviteAdmin({email, role:'moderator'})`; they sign in to the Controller with that Google account.

## 6. Player-side functions (reference)
`syncAccess, upsertProfile, createTeam, joinTeam, leaveTeam, registerForTournament, cancelRegistration, createSupportTicket, createPaymentOrder, verifyPayment` plus the HTTPS webhook `razorpayWebhook`. The Controller should not call these.
