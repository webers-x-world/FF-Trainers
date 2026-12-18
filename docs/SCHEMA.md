# FF Trainers – Database schema (Firestore)

All timestamps are Firestore `Timestamp`. **Clients never write these collections directly** (except flipping `notifications.read`).
All writes go through Cloud Functions (see `CONTROLLER_API.md`), which validate input and check permissions server-side.

Legend: 🌐 public read · 👤 owner-of-doc read · 🛡 staff read · 🔒 no client access

## Identity & access

### `users/{uid}` 👤🛡
| field | type | notes |
|---|---|---|
| email | string | lower-case, verified Google email |
| fullName, photoURL | string | |
| ffUid | string | 8–12 digits, unique (see `ffUids`) |
| ign | string | in-game name |
| gameVersion | `FF` \| `FF_MAX` | |
| profileComplete | bool | server-set |
| banned | bool | set only via `setUserBan` |
| createdAt, updatedAt | ts | |

### `ffUids/{ffUid}` 🔒
`{ uid, createdAt }` – uniqueness index for Free Fire UIDs (transactionally maintained).

### `admins/{uid}` (self or owner read)
`{ email, role: owner|admin|moderator|support, active, grantedBy, createdAt, updatedAt }`
The **owner** doc is created/refreshed by `syncAccess` only when the signed-in token is a *verified Google token whose email equals the server-side `OWNER_EMAIL`*. `owner` can never be granted through any API.

### `adminInvites/{email}` (owner read)
`{ role, grantedBy, createdAt }` – allowlist entry. Consumed on that email's first sign-in (`syncAccess`).

## Tournaments

### `tournaments/{tid}` 🌐 (only when `published == true`; staff read all)
| field | type | notes |
|---|---|---|
| title, description, rules, map, prizeDescription | string | |
| game | `BR` \| `CS` | derived from mode |
| mode | `solo`\|`duo`\|`squad`\|`cs1v1`\|`cs2v2`\|`cs4v4` | |
| teamSize | int | 1, 2 or 4 (derived from mode) |
| gameVersion | `FF`\|`FF_MAX`\|`BOTH` | who may register |
| status | `draft`\|`upcoming`\|`registration_open`\|`registration_closed`\|`live`\|`completed`\|`cancelled` | |
| published | bool | visibility on the player site |
| maxSlots, filledSlots, slotCounter | int | `filledSlots` is transactional; `slotCounter` only grows (slot numbers) |
| entryFee, prizePool | int (INR) | `entryFee: 0` = free |
| autoApprove | bool | skip manual review after registration/payment |
| startsAt, registrationClosesAt | ts | |
| scoring | `{ placement: int[], perKill: int }` | optional; defaults in `functions/lib/constants.js` |
| bannerUrl | https url | |
| createdBy, createdAt, updatedAt | | |

### `matches/{mid}` 🌐 (parent tournament published)
`{ tournamentId, name, order, scheduledAt, map, status: scheduled|live|completed|cancelled }`

### `matchRooms/{mid}` (🔒 except below)
`{ tournamentId, matchId, roomId, password, released, releasedAt, updatedAt }`
Readable by owner/admin/moderator, **or** by a player whose `registrations/{tid}_{uid}.status == 'approved'` **and** `released == true` (enforced in `firestore.rules`). Credentials are never written to audit logs.

### `registrations/{tid}_{uid}` 👤🛡 — one doc **per player**
`{ tournamentId, tournamentTitle, game, mode, uid, entryId, teamId, teamName, isCaptain, fullName, email, ign, ffUid, gameVersion, status, paymentStatus, amount, slotNo, reviewNote, reviewedBy, reviewedAt, createdAt, updatedAt }`
- `entryId` groups an entry: `solo_{uid}` for solo, the `teams` doc id for team modes. Controller reviews **by entry**.
- `status`: `pending_payment` → (paid) → `pending`/`approved`; `pending` → `approved`/`rejected`; any → `cancelled`.
- `paymentStatus`: `free` \| `unpaid` \| `paid`.
- A player may re-register after `rejected`/`cancelled` (doc is overwritten).

### `teams/{teamId}` (members & staff read)
`{ tournamentId, name, captainUid, inviteCode(6 chars), members:[{uid,ign,ffUid,gameVersion}], memberUids:[], teamSize, registered, createdAt, updatedAt }`

### `teamMembers/{tid}_{uid}` 🔒/👤
`{ teamId, tournamentId, uid }` – guarantees a player is in at most one team per tournament.

## Results

### `matchResults/{mid}` 🌐 (parent tournament published)
`{ tournamentId, matchId, matchName, entries:[{ entryId, name, members:[{uid,ign}], placement, kills, points?, autoPoints }], publishedBy, publishedAt }`
`points` exists only for an explicit manual override; `autoPoints` is display-only. Leaderboards recompute from the current scoring rules.

### `leaderboards/{tid}` 🌐
`{ tournamentId, tournamentTitle, game, mode, matchesPlayed, adjustments:{[entryId]:int}, rows:[{ rank, entryId, name, members, points, kills, wins, matches, adjustment }], updatedAt }`
Ranking: points ↓, wins ↓, kills ↓, name; exact ties share a rank.

### `globalLeaderboard/current` 🌐
`{ rows:[{ rank, uid, ign, points, kills, wins, matches, tournaments }] (top 100), updatedAt }`

## Money

### `payments/{razorpayOrderId}` 👤 (+ owner/admin/support)
`{ orderId, uid, tournamentId, tournamentTitle, entryId, amount(paise), currency, provider, status: created|paid|refunded|amount_mismatch, paymentId, needsRefund, refundNote, paidAt, createdAt, updatedAt }`
Amount is always taken from the tournament doc on the server, never from the client.

## Communication & ops

- `notifications/{id}` 👤 `{ uid, title, body, type, link, read, createdAt }` – client may only set `read`.
- `announcements/{id}` 🌐 `{ title, body, tournamentId|null, pinned, createdBy, createdAt }`
- `supportTickets/{id}` 👤🛡 `{ uid, email, ign, subject, message, category, status: open|answered|closed, reply, repliedBy, repliedAt, createdAt, updatedAt }`
- `settings/public` 🌐 (writes: owner via `updateSettings`) `{ paymentsEnabled, supportEmail, whatsappUrl, instagramUrl }`
- `auditLogs/{id}` (owner/admin read) `{ actorUid, actorEmail, actorRole, action, target, details, createdAt }` – written by every Controller mutation.

## Indexes
See `firestore.indexes.json` (deploy with `firebase deploy --only firestore:indexes`).
