// Headless UI smoke test. Run: node tests/ui/smoke.js   (uses the pre-installed Playwright + Chromium)
const http = require('http'); const fs = require('fs'); const path = require('path');
const { chromium } = require(process.env.PW_PATH || 'playwright');
const WEB = path.resolve(__dirname, '../../web'); const SEED = require('./seed.js');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
const OUT = process.env.SHOTS || path.resolve(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  let f = p === '/__mock/fb.js' ? path.join(__dirname, 'mock-fb.js') : path.join(WEB, p === '/' ? 'index.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(WEB, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'text/plain', 'Access-Control-Allow-Origin': '*' });
  fs.createReadStream(f).pipe(res);
});

let failures = 0;
const ok = (c, m) => { if (!c) { failures++; console.log('  ✗ FAIL:', m); } else console.log('  ✓', m); };

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch();

  async function newPage({ user = null, seed = SEED, viewport = { width: 1280, height: 900 } } = {}) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_FAILED|net::|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
    await page.route(/gstatic\.com\/firebasejs/, (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: `export * from '${base}/__mock/fb.js';` }));
    await page.route(/fonts\.(googleapis|gstatic)\.com|checkout\.razorpay\.com/, (r) => r.abort());
    // config: pretend Firebase is configured
    await page.route(/firebase-config\.js$/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const firebaseConfig={};export const FUNCTIONS_REGION='asia-south1';export const CONFIGURED=true;export const USE_EMULATORS=false;" }));
    await page.addInitScript(({ s, u }) => { window.__SEED = s; window.__START_USER = u; window.__LOGIN_USER = { uid: 'u1', email: 'rahul@gmail.com', displayName: 'Rahul Sharma' }; }, { s: seed, u: user });
    return { page, errors, ctx };
  }
  const settle = (page, ms = 400) => page.waitForTimeout(ms);
  const USER = { uid: 'u1', email: 'rahul@gmail.com', displayName: 'Rahul Sharma' };

  // ---------- 1. anonymous browsing ----------
  console.log('\n[1] Anonymous: home, BR, CS, tournament page, leaderboard, results, legal');
  let { page, errors } = await newPage();
  await page.goto(base + '/#/'); await settle(page);
  ok((await page.locator('.hero h1').textContent()).toLowerCase().includes('free fire'), 'home hero renders');
  const openCards = await page.locator('#open .tcard').count();
  ok(openCards === 3, `home lists 3 open published tournaments (got ${openCards})`);
  ok(!(await page.content()).includes('Hidden Draft'), 'unpublished tournament is not listed');
  ok((await page.locator('#ann').textContent()).includes('Welcome to FF Trainers'), 'announcement shown');
  ok((await page.locator('.topbar .btn').textContent()).trim().toLowerCase() === 'login', 'header shows Login when signed out');
  await page.screenshot({ path: `${OUT}/home-desktop.png` });

  await page.goto(base + '/#/br'); await settle(page);
  ok((await page.locator('.tcard').count()) === 3, 'BR page lists 3 published BR tournaments');
  await page.click('.chip[data-g="mode"][data-v="squad"]'); await settle(page, 100);
  ok((await page.locator('.tcard').count()) === 1, 'mode filter: Squad -> 1');
  ok(!(await page.locator('.tcard h3').innerHTML()).includes('<b>'), 'tournament title is HTML-escaped (XSS safe)');
  await page.goto(base + '/#/cs'); await settle(page);
  ok((await page.locator('.tcard').count()) === 1, 'CS page lists 1 CS tournament');

  await page.goto(base + '/#/tournament/brSolo'); await settle(page);
  ok((await page.locator('h1').textContent()).includes('Sunday Solo Showdown'), 'tournament details render');
  ok((await page.locator('#action').textContent()).includes('Login to register'), 'anonymous sees Login to register');
  ok((await page.locator('#schedule').textContent()).includes('Round 1'), 'match schedule rendered');
  ok((await page.locator('#rules').textContent()).includes('No teaming'), 'rules rendered');
  await page.goto(base + '/#/tournament/secret'); await settle(page);
  ok((await page.content()).includes('Hidden Draft') === false, 'draft tournament title not leaked');

  await page.goto(base + '/#/leaderboard'); await settle(page);
  ok((await page.locator('tbody tr').count()) === 2, 'global leaderboard shows 2 rows');
  await page.click('[data-tab="event"]'); await settle(page, 100);
  ok((await page.locator('tbody').textContent()).includes('AlphaKing'), 'tournament leaderboard tab shows standings');
  await page.goto(base + '/#/results'); await settle(page);
  ok((await page.locator('.card h3').first().textContent()).includes('Finished Cup'), 'results list shows tournament');
  await page.goto(base + '/#/results/done'); await settle(page);
  ok((await page.locator('#d').textContent()).includes('Match 1') && (await page.locator('#d').textContent()).includes('BetaBoss'), 'match results detail renders');
  await page.goto(base + '/#/terms'); await settle(page, 100);
  ok((await page.locator('article').textContent()).includes('Fair play'), 'terms page renders');
  await page.goto(base + '/#/privacy'); await settle(page, 100);
  ok((await page.locator('article').textContent()).includes('What we collect'), 'privacy page renders');
  await page.goto(base + '/#/dashboard'); await settle(page);
  ok(page.url().includes('#/login'), 'protected route redirects anonymous user to login');
  ok(errors.length === 0, `no JS errors (${errors.join(' | ') || 'none'})`);
  await page.context().close();

  // ---------- 2. login, profile, register ----------
  console.log('\n[2] Login -> profile -> solo register -> duo team -> paid');
  ({ page, errors } = await newPage({ viewport: { width: 390, height: 844 } }));
  await page.goto(base + '/#/login'); await settle(page, 200);
  await page.click('#g'); await settle(page, 600);
  ok(page.url().includes('#/profile'), 'new Google user is sent to complete profile');
  await page.screenshot({ path: `${OUT}/profile-mobile.png` });
  await page.fill('#ffUid', 'abc'); await page.fill('#ign', 'RahulFF'); await page.selectOption('#gameVersion', 'FF');
  await page.click('button[type=submit]'); await settle(page, 200);
  ok((await page.locator('#toasts').textContent()).includes('8 to 12 digits'), 'invalid UID rejected client-side');
  await page.fill('#ffUid', '1234567890'); await page.click('button[type=submit]'); await settle(page, 700);
  ok(page.url().includes('#/dashboard'), 'saving first profile goes to dashboard');
  ok((await page.locator('h1').textContent()).includes('RahulFF'), 'dashboard greets by in-game name');
  await page.screenshot({ path: `${OUT}/dashboard-mobile.png` });

  await page.goto(base + '/#/tournament/brSolo'); await settle(page);
  await page.click('[data-act="register"]'); await settle(page, 600);
  ok((await page.locator('#action').textContent()).includes('Your registration'), 'solo free registration shows status card (realtime)');
  ok((await page.locator('#action').textContent()).includes('Awaiting approval'), 'status = awaiting approval');
  ok((await page.locator('.kv').first().textContent()).includes('21 / 48'), 'slot counter updated live (21/48)');
  await page.screenshot({ path: `${OUT}/tournament-mobile.png`, fullPage: true });

  await page.goto(base + '/#/tournament/csDuo'); await settle(page);
  ok((await page.locator('#action').textContent()).includes('Create a team'), 'duo tournament shows team create/join');
  await page.fill('#team-name', 'Red Dragons'); await page.click('[data-act="create-team"]'); await settle(page, 500);
  ok((await page.locator('#action').textContent()).includes('Team: Red Dragons') && (await page.locator('#action').textContent()).includes('ABC234'), 'team created, invite code visible');
  ok(await page.locator('[data-act="register"]').isDisabled(), 'team register disabled until team is full');

  await page.goto(base + '/#/tournament/brSquad'); await settle(page);
  ok((await page.locator('#action').textContent()).includes('Wrong game version'), 'FF player blocked from FF MAX-only tournament');
  await page.goto(base + '/#/my'); await settle(page);
  ok((await page.locator('.card h3').first().textContent()).includes('Sunday Solo Showdown'), 'My Tournaments lists the registration');

  await page.goto(base + '/#/support'); await settle(page, 300);
  await page.fill('#sub', 'Payment issue'); await page.fill('#msg', 'My payment is stuck, please help me.'); await page.click('button[type=submit]'); await settle(page, 400);
  ok((await page.locator('#t').textContent()).includes('Payment issue'), 'support ticket submitted and listed');
  await page.goto(base + '/#/payments'); await settle(page, 300);
  ok((await page.locator('.empty').textContent()).includes('No payments yet'), 'payments empty state');
  await page.goto(base + '/#/notifications'); await settle(page, 300);
  ok((await page.locator('#l').textContent()).includes('All quiet'), 'notifications empty state');
  ok(errors.length === 0, `no JS errors (${errors.join(' | ') || 'none'})`);
  await page.context().close();

  // ---------- 3. approved player sees room only when released ----------
  console.log('\n[3] Room credentials visibility');
  const seed3 = JSON.parse(JSON.stringify(SEED));
  seed3.users.u1 = { email: 'rahul@gmail.com', fullName: 'Rahul', ign: 'RahulFF', ffUid: '1234567890', gameVersion: 'FF', profileComplete: true };
  seed3.registrations['brSolo_u1'] = { tournamentId: 'brSolo', tournamentTitle: 'Sunday Solo Showdown', mode: 'solo', uid: 'u1', entryId: 'solo_u1', isCaptain: true, ign: 'RahulFF', status: 'approved', paymentStatus: 'free', amount: 0, slotNo: 4, createdAt: { $ts: Date.now() } };
  ({ page, errors } = await newPage({ user: USER, seed: seed3 }));
  await page.goto(base + '/#/tournament/brSolo'); await settle(page, 600);
  ok((await page.locator('#schedule').textContent()).includes('will appear here when released'), 'approved player: room hidden before release');
  await page.evaluate(() => { window.__store.matchRooms.r1 = { tournamentId: 'brSolo', matchId: 'r1', released: true, roomId: '55667788', password: 'secret9' }; window.dispatchEvent(new Event('x')); });
  await page.evaluate(() => { /* trigger listeners via a benign doc update */ const u = window.__store.users.u1; u.ign = 'RahulFF'; });
  // listeners only re-fire on writes through the mock API; simulate Controller release by calling mock updateDoc path:
  await page.evaluate(async () => { const m = await import(location.origin + '/__mock/fb.js'); await m.updateDoc(m.doc({}, 'matchRooms', 'r1'), { released: true }); });
  await settle(page, 700);
  const sched = await page.locator('#schedule').textContent();
  ok(sched.includes('55667788') && sched.includes('secret9'), 'room ID + password appear live after release');
  await page.screenshot({ path: `${OUT}/room-desktop.png`, fullPage: true });
  ok(errors.length === 0, `no JS errors (${errors.join(' | ') || 'none'})`);
  await page.context().close();

  // non-approved user never sees credentials
  const seed4 = JSON.parse(JSON.stringify(seed3)); seed4.registrations.brSolo_u1.status = 'pending'; seed4.matchRooms.r1 = { tournamentId: 'brSolo', matchId: 'r1', released: true, roomId: '55667788', password: 'secret9' };
  ({ page, errors } = await newPage({ user: USER, seed: seed4 }));
  await page.goto(base + '/#/tournament/brSolo'); await settle(page, 600);
  ok(!(await page.content()).includes('55667788'), 'pending (not approved) player never gets room credentials rendered');
  await page.context().close();

  await browser.close(); server.close();
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll UI smoke checks passed');
  process.exit(failures ? 1 : 0);
})();
