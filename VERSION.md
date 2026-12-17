# MatchDay — version record (source of truth for the live app)

LIVE on vvpmatchingapp.netlify.app: **v0.14.5** (deployed by Bill 2026-12-11).
Built, not yet deployed: v0.14.6.
Deploy = drag the contents of app/ (index.html, sw.js, manifest.webmanifest, icon-192.png,
icon-512.png, qrcode.js, jsqr.js) onto Netlify. SQL migrations are NOT run by a deploy.
Database: migrations v0.10, v0.12, v0.14 run; v0.15 write guards applied 2026-12-15
(sql/MIGRATION_v0.15_guards.sql — triggers only, no app version depends on them).
Other tools that write to these tables: read docs/EXTERNAL_WRITES.md first.

- v0.14.6 (2026-12-15) — A device that is behind no longer overwrites the cloud. The first
  unsent change to a person snapshots the values it started from; before that person is
  pushed (and at every pull) the cloud's row is merged field by field — the device keeps
  only what it changed. Fixes: marking a kid Absent on a phone that had not synced sent its
  old field values (e.g. blank emails) back over newer ones. Renaming a job / changing its
  date now sends the job row only (it used to push the whole roster with no pull first).
  "Fill from names" now queues like any edit. NO SQL needed by the app.
  tests/test_v0146.js (17 checks; 4 fail on v0.14.5).
  Also in v0.14.6 (added 12-17): staying signed in. Kelly's PC was silently signed out of
  the cloud 12-14 → 12-17 (every one-time renewal token for its session revoked) and a
  job loaded on it never left the machine. The hourly sign-in renewal is now made once at
  a time (shared promise in a window, Web Lock across windows; a window that finds a newer
  saved token uses it), and a refused sign-in shows a red warning on the home screen, the
  roster and Settings until Reconnect. tests/test_v0146_signin.js (14 checks).
- v0.14.5 (2026-12-10) — FIX: a person/photo could leak from one job into the next one opened.
  Found 12-10: a Centauri HS Winter coach appeared as "added" on Salida HS Winter. Cause: sync
  routines read the open job from S across network awaits; switching jobs while a photo was
  still downloading stamped that photo with the NEW job, "Cloud Sync now" then re-filed the
  capture under the new job in the cloud (md_captures upserts on id), and the orphan repair
  created the person there. Now every sync routine takes a job guard and stops the moment
  the open job changes; pushes and the repair only touch records that belong to the open
  job; a capture another job on the device already holds is never re-homed; the tick waits
  while a job is loading. Interrupted work resumes next time that job is open. NO SQL.
  Likely also the real origin of the 09-03 Avery Duran / Antonito row. Cloud data for the
  12-10 case was repaired by hand (capture back to Centauri, Salida row tombstoned).
  tests/test_v0145.js (16 checks; 10 fail on v0.14.4).
- v0.14.4 (2026-11-17) — Add a field to a job while on site. "＋ Add a field to this job" on
  every person's page (and in Sync & Export): name it (Jersey #, Position, …), the box drops
  into the open form without losing anything typed, and it is on every person in the job.
  The column list now travels: cloud pull merges it as a union and sends back anything the
  cloud lacks (after the pull, so a rename elsewhere isn't overwritten); QR sync, shoot
  share and backup-ZIP merge carry it too. Person ids and the job key are untouched. Add
  only — no rename/remove of a field yet. NO SQL (md_shoots.columns already exists).
  tests/test_v0144.js (35 checks).
- v0.14.3 (2026-10-22) — "No longer there" names struck through + dimmed (roster, search,
  Excused, Who's missing, watchlist, person header; live toggle; a photo clears it; Absent
  unchanged). Name edits can't be lost: leaving a person's page (Back, phone back, camera,
  photo grid, gallery) saves changed fields first — this was the 09-21 misspelling
  bug (edit → camera → photo on old spelling, edit never saved). Save button: sticky bar,
  pointerdown keeps keyboard focus (first tap counts), double-tap latch. Add subject:
  double tap = one person. tests/test_v0143.js (28 checks). Built on live v0.14.1.
- v0.14.2 (2026-09-11) — same-name fold at import + "Merge same-name rows". DELIVERED BUT
  NEVER DEPLOYED; source lost. Not in v0.14.3. Rebuild only if needed.
- v0.14.1 — dual-sport kid visible on other team's Missing view. (live baseline, recovered
  from Netlify 2026-10-22)
- v0.14.0 — subjects re-keyed [shootId,id] (IndexedDB v3), provenance (added_at/added_by).
  NEVER deploy anything older than v0.14.0: older code can't open the v3 database.
