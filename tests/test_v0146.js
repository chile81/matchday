// MatchDay v0.14.6 — a device whose copy is behind must not overwrite what changed in the cloud
// (e.g. parent emails merged in from outside the app) when it sends an edit of its own.
// Run: node tests/test_v0146.js   (serves the app folder on :9146, drives Chromium). All names fictional.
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
}).listen(9146);

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto('http://localhost:9146/#/');
  await pg.waitForTimeout(600);

  // The phone's copy: imported last week, emails mostly blank. The cloud: same people, but the
  // office has since filled Email, moved an old address to a NEW field "Email 3", at a newer time.
  await pg.evaluate(async () => {
    const OLD = '2026-01-01T10:00:00.000Z', NEW = '2026-01-05T10:00:00.000Z';
    await dbPut('shoots', { id: 'J1', name: 'Mesa Ridge HS Winter', createdAt: nowISO(), columns: ['Student ID', 'Team', 'Email'], syncKey: 'cccc3333' });
    const ppl = [['p1', 'Aria', 'Lindqvist', 'JV', ''], ['p2', 'Bram', 'Okonjo', 'Varsity', 'old-bram@example.com'], ['p3', 'Cleo', 'Marchetti', 'JV', ''], ['p4', 'Dov', 'Ansel', 'JV', ''], ['p5', 'Esme', 'Tran', 'JV', '']];
    for (const [id, first, last, team, email] of ppl)
      await dbPut('subjects', { id, shootId: 'J1', first, last, extra: { 'Student ID': first + ' ' + last, Team: team, Email: email }, added: false, handled: false, flag: '', flagTs: 0, deviceId: 'cloud', updatedAt: OLD });
    window.CL = {
      shoot: { sync_key: 'cccc3333', name: 'Mesa Ridge HS Winter', columns: ['Student ID', 'Team', 'Email', 'Email 3'], shoot_date: '', archived: false },
      rows: ppl.map(([id, first, last, team]) => ({ shoot_key: 'cccc3333', id, first_name: first, last_name: last, added: false, handled: false, deleted: false, flag: '', flag_ts: 0, updated_at: NEW,
        extra: { 'Student ID': first + ' ' + last, Team: id === 'p3' ? 'Varsity' : team, Email: first.toLowerCase() + '-parent@example.com', 'Email 3': id === 'p2' ? 'old-bram@example.com' : '' } })),
      posts: []
    };
    CLOUD = { url: 'http://cloud.test', anon: 'x', email: 'e', access: 't', refresh: 'r', exp: Date.now() + 3600e3 };
    window.sb = async (p, opts = {}) => {
      let data = [];
      if (opts.method === 'POST' || opts.method === 'DELETE') {
        let body = null; try { body = typeof opts.body === 'string' ? JSON.parse(opts.body) : null; } catch (e) {}
        const tbl = (p.match(/\/rest\/v1\/(\w+)/) || [])[1] || p;
        CL.posts.push({ tbl, rows: body });
        if (tbl === 'md_subjects') for (const r of body) { const i = CL.rows.findIndex(x => x.id === r.id); if (i >= 0) Object.assign(CL.rows[i], r); else CL.rows.push(r); }
        data = null;
      } else if (p.includes('/md_shoots')) data = [CL.shoot];
      else if (p.includes('/md_subjects')) { const id = (p.match(/[?&]id=eq\.([^&]+)/) || [])[1]; data = id ? CL.rows.filter(r => r.id === decodeURIComponent(id)) : CL.rows; }
      const out = data == null ? data : JSON.parse(JSON.stringify(data));   // a real server never hands back shared objects
      return { ok: true, status: 200, json: async () => out, blob: async () => new Blob([]) };
    };
  });
  const stop = () => pg.evaluate(() => clearTimeout(autoSyncTimer));
  const cloud = id => pg.evaluate(id => CL.rows.find(r => r.id === id), id);
  const local = id => pg.evaluate(id => dbGet('subjects', ['J1', id]), id);
  // open the job WITHOUT letting it sync: this phone is behind, exactly as if it had been offline
  await pg.evaluate(() => nav('/shoot/J1')); await pg.waitForTimeout(300); await stop();

  console.log('§1 mark someone Absent on a phone that is behind');
  await pg.evaluate(async () => { const s = S.subjects.find(x => x.id === 'p1'); await setFlag(s, 'absent'); await cloudPushOneSubject(s); });
  let c = await cloud('p1'), l = await local('p1');
  ok(c.flag === 'absent', 'the Absent mark reached the cloud');
  ok(c.extra.Email === 'aria-parent@example.com', 'the cloud\'s email was NOT overwritten by the phone\'s blank');
  ok(l.extra.Email === 'aria-parent@example.com' && !l.dirty, 'and the phone now has the email too, nothing left queued');
  ok(Date.parse(c.updated_at) > Date.parse('2026-01-05T10:00:00.000Z'), 'row is stamped newer than the outside write, so every phone takes it');

  console.log('§2 fix a name on the person page; an old address the phone still holds does not come back');
  await pg.evaluate(() => nav('/subject/J1/p2')); await pg.waitForTimeout(300); await stop();
  await pg.fill('#eLast', 'Okonjo-Reyes');
  await pg.click('#saveBtn'); await pg.waitForTimeout(600); await stop();
  c = await cloud('p2');
  ok(c.last_name === 'Okonjo-Reyes', 'the name fix went up');
  ok(c.extra.Email === 'bram-parent@example.com' && c.extra['Email 3'] === 'old-bram@example.com', 'Email stays the new one; the old one stays parked in Email 3');

  console.log('§3 both sides changed the same field → the person holding the phone wins, the rest follows the cloud');
  await pg.evaluate(() => nav('/subject/J1/p3')); await pg.waitForTimeout(300); await stop();
  await pg.fill('.eExtra[data-col="Team"]', 'C Team');
  await pg.click('#saveBtn'); await pg.waitForTimeout(600); await stop();
  c = await cloud('p3');
  ok(c.extra.Team === 'C Team', 'Team is what was typed on the phone (cloud had changed it to Varsity)');
  ok(c.extra.Email === 'cleo-parent@example.com', 'Email, which the phone did not touch, follows the cloud');

  console.log('§4 an edit made offline is merged at the next sync, then sent');
  await pg.evaluate(async () => {
    const s = S.subjects.find(x => x.id === 'p4');
    markBase(s); s.first = 'Dov-Eli'; s.updatedAt = '2026-01-02T10:00:00.000Z'; s.dirty = 1;   // edited BEFORE the outside write, never sent
    await dbPut('subjects', s); CL.posts = [];
  });
  await pg.evaluate(() => autoSyncTick()); await pg.waitForTimeout(600); await stop();
  c = await cloud('p4'); l = await local('p4');
  ok(c.first_name === 'Dov-Eli' && c.extra.Email === 'dov-parent@example.com', 'cloud has the offline name edit AND keeps its email');
  ok(Date.parse(c.updated_at) > Date.parse('2026-01-05T10:00:00.000Z'), 'stamped newer than the outside write (an older stamp would be ignored)');
  ok(!l.dirty && !l.base, 'queue cleared on the phone');
  ok((await local('p5')).extra.Email === 'esme-parent@example.com', 'an untouched person simply took the cloud\'s values');
  ok((await pg.evaluate(() => S.shoot.columns)).includes('Email 3'), 'and the new field is on this phone\'s form');

  console.log('§5 renaming the job sends the job row only');
  await pg.evaluate(async () => {
    // put this phone behind again for one person, then rename
    const s = S.subjects.find(x => x.id === 'p5'); s.extra.Email = ''; await dbPut('subjects', s); CL.posts = [];
  });
  await pg.click('#exportBtn'); await pg.waitForTimeout(250);
  await pg.fill('#shootNameEdit', 'Mesa Ridge Winter Sports'); await pg.dispatchEvent('#shootNameEdit', 'change'); await pg.waitForTimeout(500); await stop();
  const posts = await pg.evaluate(() => CL.posts.map(p => p.tbl));
  ok(posts.includes('md_shoots') && !posts.includes('md_subjects'), 'no roster rows were pushed' + (posts.includes('md_subjects') ? ' — pushed: ' + posts.join(', ') : ''));
  ok((await cloud('p5')).extra.Email === 'esme-parent@example.com', 'so a stale copy could not blank anyone');

  console.log('§6 an edit queued before this version (no record of what changed) still behaves as before');
  await pg.evaluate(async () => {
    const s = S.subjects.find(x => x.id === 'p5'); s.extra.Email = 'typed-on-phone@example.com'; s.dirty = 1; delete s.base; s.updatedAt = '2026-01-02T10:00:00.000Z';
    await dbPut('subjects', s);
  });
  await pg.evaluate(() => autoSyncTick()); await pg.waitForTimeout(600); await stop();
  c = await cloud('p5');
  ok(c.extra.Email === 'typed-on-phone@example.com' && Date.parse(c.updated_at) > Date.parse('2026-01-05T10:00:00.000Z'), 'the phone\'s version wins and is stamped newest');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await br.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); srv.close(); process.exitCode = 1; });
