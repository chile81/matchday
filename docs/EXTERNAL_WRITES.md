# Writing to MatchDay's tables from outside the app

For any other tool or project that shares the Supabase database (the job tracker, scripts,
hand repairs). MatchDay owns `md_shoots`, `md_subjects`, `md_status`, `md_captures` and the
`mdphotos` bucket. Reading them is always fine. This page is the MatchDay side's statement of
what an outside writer may do and how the phones and the database will treat it.

## How a phone treats a row it did not write
- On sync a phone pulls every row of the open job.
- A person with no unsent edit: the phone takes the cloud's name and fields **only if the row's
  `updated_at` is newer** than its own copy.
- A person with an unsent edit (v0.14.6+): merged field by field. The phone keeps only the
  fields it changed; every other field follows the cloud. Before v0.14.6 the phone's whole
  row won.
- `md_shoots.columns` is merged as a union (v0.14.4+). Nothing is removed.
- `handled` only turns on. `flag` follows `flag_ts`, newest wins.

## What the database enforces (sql/MIGRATION_v0.15_guards.sql)
- `md_subjects`: an update whose `updated_at` is older than the stored row cannot change
  `first_name`, `last_name` or `extra`.
- `md_subjects.extra`: updates merge key by key. A key can be set to `''` but not removed.
- `md_captures`: `shoot_key` and `subject_id` cannot change after insert.
- Bypass for a deliberate repair, one transaction only: `set local md.repair = 'on';`

## Rules for an outside writer
1. Change field values only, for people who already exist. Add and remove people in the app.
2. One atomic statement per change, merging into the stored object:
   `update md_subjects set extra = extra || jsonb_build_object('Email', ...), updated_at = now() where ...`
   Never read rows, rebuild `extra` elsewhere and write the whole object back: a phone edit that
   lands in between is lost.
3. Always set `updated_at = now()`. Without it phones ignore the change.
4. A new field name must also be appended to `md_shoots.columns` for that job.
5. Do not touch `id`, `shoot_key`, `deleted`, `added`, `md_status`, `md_captures` or `mdphotos`.
6. Do not write while that job is being shot.
7. Afterwards, check: row count unchanged, no `deleted` rows added, every key in `extra` is
   listed in `md_shoots.columns`.

## Which app version is live
`VERSION.md` at the repo root. The app is deployed by hand, so the repo can be ahead of the
live site; the first line of that file says what is actually deployed.
