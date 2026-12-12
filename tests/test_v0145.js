// MatchDay v0.14.5 — a sync that is still running when you switch jobs must never write into the new job.
// Reproduces the 2026-12-10 leak: a photo mid-download for job A was stamped with job B, Cloud Sync then
// re-filed it under B in the cloud, and the orphan repair created its person on B's roster.
// Run: node tests/test_v0145.js   (serves the app folder on :9145, drives Chromium). All names fictional.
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
}).listen(9145);

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://localhost:9145/#/');
  await pg.waitForTimeout(600);

  await pg.evaluate(async () => {
    const mkShoot = (id, name, key) => ({ id, name, createdAt: nowISO(), columns: ['Team'], syncKey: key });
    await dbPut('shoots', mkShoot('JA', 'North Ridge HS Winter', 'aaaa1111'));
    await dbPut('shoots', mkShoot('JB', 'South Fork HS Winter', 'bbbb2222'));
    const mk = (job, id, first, last, team) => ({ id, shootId: job, first, last, extra: { Team: team }, added: false, handled: false, flag: '', flagTs: 0, deviceId: 'cloud', updatedAt: '2026-01-01T00:00:00.000Z' });
    await dbPut('subjects', mk('JA', 'c1', 'Coach', 'Halvorsen', 'Wrestling'));
    await dbPut('subjects', mk('JA', 'a2', 'Ilsa', 'Brandt', 'Wrestling'));
    await dbPut('subjects', mk('JB', 'b1', 'Mateo', 'Quill', 'Basketball'));
    await dbPut('subjects', mk('JB', 'b2', 'Noor', 'Estrada', 'Basketball'));
    // a real little JPEG for the cloud to serve
    const cv = document.createElement('canvas'); cv.width = 40; cv.height = 50;
    cv.getContext('2d').fillRect(0, 0, 40, 50);
    const jpeg = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.8));
    const row = (job, s) => ({ shoot_key: job, id: s.id, first_name: s.first, last_name: s.last, extra: s.extra, added: false, handled: false, flag: '', flag_ts: 0, updated_at: s.updatedAt });
    window.CL = {
      shoots: { aaaa1111: { sync_key: 'aaaa1111', name: 'North Ridge HS Winter', columns: ['Team'], shoot_date: '', archived: false },
                bbbb2222: { sync_key: 'bbbb2222', name: 'South Fork HS Winter', columns: ['Team'], shoot_date: '', archived: false } },
      subjects: { aaaa1111: (await dbAll('subjects', 'shootId', 'JA')).map(s => row('aaaa1111', s)), bbbb2222: (await dbAll('subjects', 'shootId', 'JB')).map(s => row('bbbb2222', s)) },
      captures: { aaaa1111: [{ id: 'cap-1', shoot_key: 'aaaa1111', subject_id: 'c1', taken_at: '2026-12-09T23:18:58.000Z', device_id: 'phone1', device_name: 'phone1' }], bbbb2222: [] },
      posts: [], asked: 0, gate: null, open: null
    };
    CL.gate = new Promise(r => { CL.open = r; });
    CLOUD = { url: 'http://cloud.test', anon: 'x', email: 'e', access: 't', refresh: 'r', exp: Date.now() + 3600e3 };
    const keyOf = p => (p.match(/(?:shoot_key|sync_key)=eq\.([0-9a-f]{8})/) || [])[1];
    window.sb = async (p, opts = {}) => {
      let data = [];
      if (opts.method === 'POST' || opts.method === 'DELETE') {
        let body = null; try { body = typeof opts.body === 'string' ? JSON.parse(opts.body) : null; } catch (e) {}
        CL.posts.push({ method: opts.method, path: p.split('?')[0], rows: body });
        data = null;
      } else if (p.startsWith('/storage/')) {
        CL.asked++; await CL.gate;                       // the slow download: held until the test lets go
        return { ok: true, status: 200, blob: async () => jpeg, json: async () => null };
      } else if (p.includes('/md_shoots')) data = keyOf(p) ? [CL.shoots[keyOf(p)]] : Object.values(CL.shoots);
      else if (p.includes('/md_subjects')) data = CL.subjects[keyOf(p)] || [];
      else if (p.includes('/md_captures')) data = CL.captures[keyOf(p)] || [];
      return { ok: true, status: 200, json: async () => data, blob: async () => jpeg };
    };
  });
  const stopTimer = () => pg.evaluate(() => clearTimeout(autoSyncTimer));
  const state = () => pg.evaluate(async () => ({
    capsB: (await dbAll('captures', 'shootId', 'JB')).map(c => c.id),
    capsA: (await dbAll('captures', 'shootId', 'JA')).map(c => c.id),
    subsB: (await dbAll('subjects', 'shootId', 'JB')).map(s => s.id).sort(),
    memB: S.shoot && S.shoot.id === 'JB' ? S.subjects.map(s => s.id).sort() : null,
    memCaps: [...S.caps.values()].flat().map(c => c.id),
    statusB: (await dbAll('remote', 'shootId', 'JB')).map(r => r.subjectId),
    wrong: CL.posts.filter(p => (p.rows || []).some(r => (r.shoot_key === 'bbbb2222' && (r.id === 'c1' || r.id === 'cap-1' || r.subject_id === 'c1')))).map(p => p.path),
    wrongFile: CL.posts.filter(p => p.path.includes('/mdphotos/bbbb2222/cap-1')).length
  }));

  console.log('§1 switch jobs while a photo for the old job is still downloading');
  await pg.evaluate(() => nav('/shoot/JA')); await pg.waitForTimeout(400); await stopTimer();
  await pg.evaluate(() => { window.T = autoSyncTick(); });
  await pg.waitForFunction(() => CL.asked === 1, null, { timeout: 5000 });
  await pg.evaluate(() => nav('/shoot/JB')); await pg.waitForTimeout(400); await stopTimer();
  ok(await pg.evaluate(() => S.shoot.id) === 'JB', 'South Fork is the open job, download still in flight');
  await pg.evaluate(async () => { CL.open(); await T; }); await pg.waitForTimeout(300); await stopTimer();
  let st = await state();
  ok(st.capsB.length === 0 && !st.memCaps.includes('cap-1'), 'the late photo was NOT stamped onto South Fork');
  ok(st.statusB.length === 0, 'and nobody was checked in on South Fork by it');
  ok(JSON.stringify(st.subsB) === '["b1","b2"]' && JSON.stringify(st.memB) === '["b1","b2"]', 'South Fork roster is exactly its own two people');

  console.log('§2 then “Cloud Sync now” on the new job (what turned the stray into a cloud record)');
  await pg.evaluate(() => cloudSyncNow()); await pg.waitForTimeout(700); await stopTimer();
  st = await state();
  ok(st.wrong.length === 0 && st.wrongFile === 0, 'nothing of the coach was sent under South Fork\'s key' + (st.wrong.length ? ' — sent: ' + st.wrong.join(', ') : ''));
  ok(JSON.stringify(st.subsB) === '["b1","b2"]', 'no “added” coach appeared on South Fork');
  ok(await pg.$$eval('.subject', els => els.length) === 2, 'roster on screen shows two people');

  console.log('§3 the interrupted job simply finishes next time it is open');
  await pg.evaluate(() => nav('/shoot/JA')); await pg.waitForTimeout(400); await stopTimer();
  await pg.evaluate(() => autoSyncTick()); await pg.waitForTimeout(700); await stopTimer();
  st = await state();
  ok(st.capsA.includes('cap-1') && st.capsB.length === 0, 'coach\'s photo is on North Ridge, where it was taken');
  ok(await pg.evaluate(() => isDoneId('c1')), 'and he shows checked in there');

  console.log('§4 a capture that already belongs to another job on this device is never re-homed');
  await pg.evaluate(async () => {
    // cloud (wrongly) lists North Ridge's cap-1 under South Fork for someone on South Fork's roster
    CL.captures.bbbb2222 = [{ id: 'cap-1', shoot_key: 'bbbb2222', subject_id: 'b1', taken_at: '2026-12-09T23:18:58.000Z', device_id: 'phone1', device_name: 'x' }];
  });
  await pg.evaluate(() => nav('/shoot/JB')); await pg.waitForTimeout(400); await stopTimer();
  await pg.evaluate(() => autoSyncTick()); await pg.waitForTimeout(700); await stopTimer();
  const rec = await pg.evaluate(() => dbGet('captures', 'cap-1'));
  ok(rec && rec.shootId === 'JA' && rec.subjectId === 'c1', 'local record still North Ridge / coach');
  await pg.evaluate(() => { CL.captures.bbbb2222 = []; });

  console.log('§5 pushes refuse anything that is not the open job\'s');
  const r5 = await pg.evaluate(async () => {
    CL.posts = [];
    const coach = await dbGet('subjects', ['JA', 'c1']); coach.dirty = 1;
    const one = await cloudPushOneSubject(coach);                     // JB is open
    S.subjects.push(coach);                                           // a stray in memory, as the old race left
    S.caps.set('c1', [await dbGet('captures', 'cap-1')]);
    await pushDirtySubjects(); await repairOrphanSubjectRows(); await cloudPushCaptures(null); await cloudPushShootMeta();
    S.subjects = S.subjects.filter(x => x.shootId === 'JB'); S.caps.delete('c1');
    return { one, bad: CL.posts.filter(p => (p.rows || []).some(r => r.id === 'c1' || r.id === 'cap-1' || r.subject_id === 'c1') || p.path.includes('cap-1')).map(p => p.path),
      good: CL.posts.some(p => (p.rows || []).some(r => r.id === 'b1' && r.shoot_key === 'bbbb2222')), subsB: (await dbAll('subjects', 'shootId', 'JB')).map(s => s.id).sort() };
  });
  ok(r5.one === false, 'single-person push declines a person from another job');
  ok(r5.bad.length === 0, 'batch pushes skip the stray person and photo' + (r5.bad.length ? ' — sent: ' + r5.bad.join(', ') : ''));
  ok(r5.good && JSON.stringify(r5.subsB) === '["b1","b2"]', 'the job\'s own people still go up; repair created nobody');

  console.log('§6 normal sync on one job is unchanged');
  await pg.evaluate(async () => {
    CL.captures.bbbb2222 = [{ id: 'cap-2', shoot_key: 'bbbb2222', subject_id: 'b2', taken_at: '2026-12-10T17:00:00.000Z', device_id: 'phone1', device_name: 'phone1' }];
    CL.subjects.bbbb2222.push({ shoot_key: 'bbbb2222', id: 'b3', first_name: 'Walk', last_name: 'Upton', extra: { Team: 'Basketball' }, added: true, handled: false, flag: '', flag_ts: 0, updated_at: nowISO() });
  });
  await pg.evaluate(() => autoSyncTick()); await pg.waitForTimeout(800); await stopTimer();
  st = await state();
  ok(st.capsB.includes('cap-2') && st.subsB.includes('b3'), 'a new photo and a walk-up from another phone both arrive');
  ok(await pg.evaluate(() => isDoneId('b2') && S.subjects.some(s => s.id === 'b3')), 'and show on the open roster');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await br.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); srv.close(); process.exitCode = 1; });
