# FF TRAINERS – Player Website + Shared Backend

**PLAY • COMPETE • DOMINATE**

Official Free Fire / Free Fire MAX tournament platform: BR (Solo, Duo, Squad) and CS (1v1, 2v2, 4v4).

```
fftrainers/
├─ web/                 Player Website (static ES modules, Firebase Hosting)
│  ├─ index.html, css/app.css, manifest.webmanifest, assets/ (your logo, favicon, og image)
│  └─ js/  app.js (router) · firebase.js · api.js · store.js · ui.js · pages/*.js (14 pages)
├─ functions/           Shared backend (Cloud Functions v2, Node 22)
│  ├─ index.js
│  └─ lib/ core.js · permissions.js · player.js · admin.js (Controller API) · payments.js · scoring.js · validators.js
├─ firestore.rules      Database security rules
├─ firestore.indexes.json
├─ firebase.json        Hosting + functions + emulators
├─ docs/                SCHEMA.md · CONTROLLER_API.md · DEPLOY.md
└─ tests/ui/            Headless UI smoke test (mock Firebase)
```

Start with **docs/DEPLOY.md**. The Controller developer needs **docs/CONTROLLER_API.md** and **docs/SCHEMA.md**.

## Security model in one paragraph
Players sign in with Google only. Admin power comes **only** from server data: the owner is the verified Google account equal to the server-side `OWNER_EMAIL`; everyone else needs an entry in the owner-managed allowlist (`adminInvites` → `admins`). Every Controller function re-checks the caller's role in Firestore, every client write to the database is denied by rules, room credentials are readable only by approved players after release, and payments are verified on the server with HMAC signatures.
