// MatchDay v0.14.6 — the cloud sign-in is renewed once at a time, and a lost sign-in is shown.
// Reproduces 2026-12-14: a desk PC was silently signed out for three days and a new job never left it.
// Run: node tests/test_v0146_signin.js   (serves the app folder on :9147, drives Chromium). Fictional data.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', 'app');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const srv = http.createServer((q, r) => {
  let f = decodeURIComponent(q.url.split('?')[0]); if (f === '/') f = '/index.html';
  const p = path.join(ROOT, f);
  if (!p.startsWith(ROOT) || !fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  const ty = { '.html': 'text/html', '.js': 'application/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }[path.extname(p)] || 'application/octet-stream';
  r.writeHead(200, { 'Content-Type': ty }); fs.createReadStream(p).pipe(r);
}).listen(9147);

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://localhost:9147/#/');
  await pg.waitForTimeout(600);
  // a pretend auth server: each one-time token works once; using a spent one cancels the sign-in for good
  await pg.evaluate(async () => {
    window.AUTH = { valid: 'r1', n: 0, calls: 0, dead: false, offline: false, rest: 0 };
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, opts = {}) => {
      url = String(url);
      if (!url.startsWith('http://cloud.test')) return realFetch(url, opts);
      if (AUTH.offline) throw new TypeError('Failed to fetch');
      const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/auth/v1/token')) {
        AUTH.calls++;
        await new Promise(r => setTimeout(r, 60));                       // a real round trip takes a moment
        const tok = JSON.parse(opts.body).refresh_token;
        if (AUTH.dead || tok !== AUTH.valid) { AUTH.dead = true; return json(400, { error: 'invalid_grant' }); }
        AUTH.n++; AUTH.valid = 'r' + (AUTH.n + 1);
        return json(200, { access_token: 'a' + AUTH.n, refresh_token: AUTH.valid, expires_in: 3600 });
      }
      AUTH.rest++;
      return json(200, []);
    };
    CLOUD = { url: 'http://cloud.test', anon: 'x', email: 'e', access: 'old', refresh: 'r1', exp: 0 };   // access token already expired
    await setMeta('cloud', CLOUD);
    await dbPut('shoots', { id: 'J1', name: 'Pine Ridge Senior Banners', createdAt: nowISO(), columns: ['Grade'], syncKey: 'dddd4444' });
    await dbPut('subjects', { id: 's1', shootId: 'J1', first: 'Ada', last: 'Quill', extra: { Grade: '12' }, added: false, deviceId: DEVICE.id, updatedAt: nowISO() });
  });
  const stop = () => pg.evaluate(() => clearTimeout(autoSyncTimer));

  console.log('§1 several requests need a fresh sign-in at the same moment');
  let r = await pg.evaluate(async () => {
    const toks = await Promise.all([cloudToken(), cloudToken(), sbJson('/rest/v1/md_shoots?select=*'), cloudToken()]);
    return { toks: [toks[0], toks[1], toks[3]], calls: AUTH.calls, dead: AUTH.dead, down: CLOUD_DOWN, saved: (await getMeta('cloud')).refresh };
  });
  ok(r.calls === 1, `one renewal went to the server, not four (saw ${r.calls})`);
  ok(!r.dead && !r.down && r.toks.every(t => t === 'a1'), 'sign-in intact, everyone got the same new token');
  ok(r.saved === 'r2', 'the new one-time token is saved for the next window');

  console.log('§2 another window of the app already renewed');
  r = await pg.evaluate(async () => {
    // the other window renewed (server moved on to r3) and saved it; this window still holds r2 in memory
    AUTH.n = 2; AUTH.valid = 'r3';
    await setMeta('cloud', { ...CLOUD, access: 'a2', refresh: 'r3', exp: Date.now() + 3600e3 });
    CLOUD.exp = 0; AUTH.calls = 0;
    const t = await cloudToken();
    return { t, calls: AUTH.calls, dead: AUTH.dead, mem: CLOUD.refresh };
  });
  ok(r.t === 'a2' && r.calls === 0, 'this window used the other window\'s token and did not spend the old one');
  ok(!r.dead && r.mem === 'r3', 'sign-in intact');

  console.log('§3 no signal is not the same as signed out');
  r = await pg.evaluate(async () => {
    CLOUD.exp = 0; await setMeta('cloud', CLOUD); AUTH.offline = true;
    let err = ''; try { await cloudToken(); } catch (e) { err = e.message; }
    AUTH.offline = false;
    return { err: !!err, down: CLOUD_DOWN };
  });
  ok(r.err && !r.down, 'a failed connection raises no signed-out warning');

  console.log('§4 the server has ended the sign-in → the app says so, everywhere');
  await pg.evaluate(async () => { AUTH.dead = true; CLOUD.exp = 0; await setMeta('cloud', CLOUD); nav('/shoot/J1'); });
  await pg.waitForTimeout(400); await stop();
  await pg.evaluate(() => autoSyncTick()); await pg.waitForTimeout(500); await stop();
  ok(await pg.evaluate(() => CLOUD_DOWN) === true, 'the background sync noticed');
  ok(await pg.$eval('#cloudDownChip', e => e.style.display !== 'none' && /Signed out/.test(e.textContent)), 'roster shows a red "Signed out — tap to reconnect" chip');
  ok(/Signed out of Cloud Sync/.test(await pg.$eval('#toast', e => e.textContent)), 'and a message popped up when it happened');
  await pg.evaluate(() => nav('/')); await pg.waitForTimeout(500);
  ok(await pg.$('#cloudDownCard') !== null, 'home screen carries the warning card');
  await pg.click('#cloudDownCard'); await pg.waitForTimeout(400);
  ok((await pg.evaluate(() => location.hash)) === '#/settings' && /signed out/.test(await pg.$eval('.content', e => e.textContent)), 'tapping it opens Settings, which says signed out');

  console.log('§5 Reconnect clears it and the waiting job goes up');
  await pg.evaluate(async () => {
    AUTH.dead = false; AUTH.valid = 'fresh1'; AUTH.n = 10;
    // what the Reconnect button does once the password is accepted
    CLOUD = { url: 'http://cloud.test', anon: 'x', email: 'e', access: 'a-new', refresh: 'fresh1', exp: Date.now() + 3600e3 };
    await setMeta('cloud', CLOUD); setCloudDown(false);
    nav('/shoot/J1');
  });
  await pg.waitForTimeout(400); await stop();
  ok(await pg.$eval('#cloudDownChip', e => e.style.display === 'none'), 'warning gone from the roster');
  r = await pg.evaluate(async () => { AUTH.rest = 0; await cloudSyncNow(); return { rest: AUTH.rest, down: CLOUD_DOWN, toast: document.querySelector('#toast').textContent }; });
  await stop();
  ok(r.rest > 3 && !r.down && /Cloud ✓/.test(r.toast), 'Cloud Sync now runs clean: ' + r.toast);

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await br.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); srv.close(); process.exitCode = 1; });
