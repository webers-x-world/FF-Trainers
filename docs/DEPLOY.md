# FF Trainers – Deployment guide

Stack: static ES-module website (`web/`) on **Firebase Hosting** · **Firebase Auth** (Google) · **Firestore** · **Cloud Functions v2** (Node 22, region `asia-south1`) · **Razorpay** (optional).

> Cloud Functions and Secret Manager require the **Blaze (pay-as-you-go)** plan. A card is needed, but normal tournament traffic stays inside the free quotas. Set a budget alert in Google Cloud.

## 1. Firebase project
1. Console → *Add project* (e.g. `ff-trainers`).
2. **Build → Authentication → Sign-in method → Google → Enable.** Set a support email.
3. **Authentication → Settings → Authorized domains:** add your production domain(s) (and the Controller's).
4. **Build → Firestore Database → Create database** (production mode, location `asia-south1` Mumbai).
5. Project settings → *Your apps* → add a **Web app** → copy the config into `web/js/firebase-config.js`.
   (These values are public by design. Security comes from the rules + server checks.)
6. Upgrade to **Blaze**.

## 2. Local tools
```bash
npm i -g firebase-tools
firebase login
cd fftrainers
firebase use --add            # pick your project
cd functions && npm install && cd ..
```

## 3. Configure the owner (server-side only)
```bash
cp functions/.env.example functions/.env
# edit functions/.env  ->  OWNER_EMAIL=your-google-email@gmail.com
```
Only a **verified Google sign-in** whose email equals `OWNER_EMAIL` becomes Super Admin. `functions/.env` is git-ignored and is never shipped to the browser.

## 4. Deploy backend
```bash
firebase deploy --only firestore:rules,firestore:indexes
firebase deploy --only functions
```
The first functions deploy asks to enable some Google APIs: say yes. Index builds can take a few minutes; a query that errors with *"requires an index"* will log a console link until it finishes.

## 5. Deploy the website
```bash
firebase deploy --only hosting
```
Custom domain: Console → Hosting → *Add custom domain* (e.g. `fftrainers.in` or a subdomain such as `ff.estrainers.in`) and add the DNS records it shows.
(`estrainers.in` currently serves a separate BGMI site, so use a different domain or subdomain for FF Trainers.)

## 6. First-run checklist
1. Open the site → **Login with the OWNER_EMAIL Google account**. `syncAccess` creates `admins/{uid}` with role `owner`.
2. Sign in with any *other* Google account → it must **not** get any admin access (`role: null`).
3. Optional: set contact links (owner, via Controller or `updateSettings`): `{ supportEmail, whatsappUrl, instagramUrl }`.
4. Build the Controller against `docs/CONTROLLER_API.md`. Until the Controller exists you can create test data from the Firebase console (Firestore) – direct writes from the console always work for the project owner.

## 7. Payments (optional – leave off until ready)
Free tournaments work with no payment setup. To enable paid entry:
1. Create a Razorpay account, complete KYC, and enable **UPI** in *Settings → Payment methods*.
2. Put the **Key ID** in `functions/.env` → `RAZORPAY_KEY_ID=rzp_live_xxx`.
3. Store secrets (never in code):
   ```bash
   firebase functions:secrets:set RAZORPAY_KEY_SECRET
   firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET
   ```
4. Redeploy functions: `firebase deploy --only functions`.
5. Razorpay Dashboard → *Webhooks* → add  
   `https://asia-south1-<PROJECT_ID>.cloudfunctions.net/razorpayWebhook`  
   events **payment.captured, order.paid, payment.failed**, with the same webhook secret as step 3.
6. Owner turns on paid entry: `updateSettings({ paymentsEnabled: true })` (Controller).
7. Test with Razorpay **test keys** first (`rzp_test_…`) and test UPI, including a payment that you abandon (slot is released after 15 minutes) and a duplicate webhook (idempotent).

How it stays secure: the amount comes from the tournament document on the server; the browser result is verified with an HMAC signature; the webhook (raw-body HMAC) is the source of truth; settling is idempotent; an amount mismatch is flagged instead of approved; money received after a slot expired is flagged `needsRefund`.

## 8. Local development with emulators
```bash
firebase emulators:start         # Auth 9099, Firestore 8080, Functions 5001, Hosting 5000
# open http://localhost:5000/?emulators
```
Create `functions/.env` first. Sign in through the Auth emulator popup using the same email as `OWNER_EMAIL` to test the owner path.

## 9. Tests included
```bash
cd functions && npm test                          # 24 tests: permissions, validators, scoring, owner-only authorization (stubbed Firebase)
PW_PATH=<path-to-playwright> node tests/ui/smoke.js   # headless UI smoke test (mock Firebase)
```

## 10. Before going live – security checklist
- [ ] `OWNER_EMAIL` set; verify a second Google account gets **no** admin access.
- [ ] Rules deployed (`firebase deploy --only firestore:rules`); try reading `matchRooms` / other players' `registrations` from the browser console as a normal user → must be denied.
- [ ] Run the **Firebase emulator rules tests** for your own scenarios (the rules were reviewed but could not be executed in the build environment).
- [ ] Razorpay secrets stored via Secret Manager; test webhook with a wrong signature → 400.
- [ ] Budget alert set; App Check (reCAPTCHA Enterprise) enabled for Auth/Firestore/Functions if you see abuse.
- [ ] Terms/Privacy reviewed by a lawyer. **Entry fees combined with cash prizes can fall under online-gaming / real-money-game rules in India. Get legal advice before enabling paid tournaments.**
- [ ] Keep paid entry **off** (`paymentsEnabled: false`) until all of the above is done.

## 11. Known limitations
- No Next.js build: the site is plain ES modules (no bundler) so it deploys anywhere static and needs no build step. Firebase SDK is loaded from Google's CDN (`gstatic.com`).
- Global leaderboard is rebuilt by scanning all tournament leaderboards on every results change (fine for hundreds of tournaments; move to a trigger/aggregate later).
- Refunds are manual: refund in Razorpay, then `markPaymentRefunded`.
- Room credentials are plain text in Firestore, protected by rules; they are short-lived match codes, not long-term secrets.
