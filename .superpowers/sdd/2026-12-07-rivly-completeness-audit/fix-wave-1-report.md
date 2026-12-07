# Fix wave 1 — final whole-plan review findings

Source: `final-review.md`, range `ab2573a..44ac35f`. All 6 findings (1 Important, 5 Minor) fixed
in one pass on top of `44ac35f`.

## I1. `/study` row wrongly described as Supabase-backed

File: `docs/superpowers/specs/2026-12-07-rivly-completion-design.md`, `/study` row of the
"Completeness audit findings (Task 4)" table.

Confirmed myself by reading `apps/web/src/hooks/useFocusRooms.ts`: it calls
`api.focusRooms.{list,join,leave,heartbeat}` (worker routes, D1-backed), polls every 15s
(`POLL_INTERVAL_MS`) with a 60s heartbeat, and has no realtime subscription. The hook's own header
comment explains D1/Workers has no equivalent to Supabase's `postgres_changes` and that the old
subscription never worked in production.

Fix: rewrote the row to state the real architecture — D1 `focus_rooms` table seeded in
`worker/migrations_app/0003_revived_features.sql:58`, accessed via `worker/src/routes/focusRooms.ts`
through `api.focusRooms.*`, 15s poll + 60s heartbeat, no realtime by design. Kept the row's
`thin-but-real` status and the genuine mislabeled-ambient-audio finding, which the review
reconfirmed as accurate.

## M1. `useAuth.ts` dead `sessionToken` dependency

`apps/web/src/hooks/useAuth.ts`. Removed `sessionToken` — it sat in the `session` memo's
dependency array but was never read in the memoized value, so every better-auth token rotation
produced a new `session`/`user` object and re-fired every effect/callback keyed on `user`
(App.tsx's waitlist check, `useEvents`'s `addEvent`), the exact churn class Task 1 existed to
kill. Deleted the unused variable and its deps-array entry; the memo's real identity now only
changes on `sessionUserId`/`sessionUserEmail`/`sessionUserName`, as intended.

## M2. `useAuth.ts` missing optional chain on `user`

`apps/web/src/hooks/useAuth.ts`. `betterAuthSession?.user.id` etc. would throw if a non-null
session ever carried an absent `user`. Changed to `betterAuthSession?.user?.id` (and the
`.email`/`.name` siblings) so a malformed session degrades to `null` instead of throwing.

## M3. `/api/inbox/status` outer catch doesn't mark the response as degraded

`worker/src/routes/inbox.ts`, `/status` route's outer catch. Added an `error: 'Status check
failed, try again'` field to the degraded 200 response, matching the sibling `/sent` handler's
pattern of surfacing an `error` field on failure instead of silently returning a healthy-looking
"not connected" shape.

## M4. Table uses route/component names loosely for `/study`

Folded into the I1 fix: the row header now reads `` `/study` (`StudyTogetherPage.tsx`) ``,
and the hook doing the actual work is named inline (`useFocusRooms` in
`apps/web/src/hooks/useFocusRooms.ts`), consistent with how other rows in the table name their
hooks.

## M5. Aggregated verification debt not stated for the merge reader

Added a "Verification debt (combined, for the merge reader)" paragraph at the end of the
Completeness audit findings section in
`docs/superpowers/specs/2026-12-07-rivly-completion-design.md`, stating plainly that this branch
is green by test, not by observation, and listing the three deferred live checks (Task 1's
`/settings` events-poll check, Task 2's live `/api/inbox/status` 200 blocked by a Cloudflare
429, and this task's reviewer taking 6 of 12 route rows on the report's word) as one combined
fact rather than three separate disclosures.

## Verification

- `cd apps/web && npm test` (`--run`): **67 files / 680 tests passed, 0 failed.**
- `cd worker && npm test` (`--run`): **17 files / 143 tests passed, 0 failed.**
- Both counts match the review's own HEAD baseline (680/0 and 143/0), confirming none of the six
  fixes regressed anything.
- All six findings fixed as one commit on top of `44ac35f`.
