# Rivly completion pass: visual refresh, Gmail inbox, WhatsApp — Design

**Status:** awaiting approval
**Repo:** rivly-assistant (apps/web + worker). WhatsApp automation also touches
`F:\Personal Assistant\app` (Nova's backend) — see Approaches.

## Intent and why

The founder's standing frustration: the product feels unfinished relative to what was discussed
over many sessions, and recent real engineering work (the Supabase→Cloudflare migration, Google
sign-in, a runaway-request bug) was invisible to them because it lived on an undeployed preview
branch. Separately, the existing visual pass (avatar unification, color balance, homepage refresh,
typography, nav) — real, merged, confirmed via git history — still doesn't meet the bar wanted.
And two features discussed but never built (reading Gmail as a real Rivly page, WhatsApp access)
are still missing. This is the founder's explicit "last ask before I stop asking you to fix
things" — the plan must be real, complete, and not require another round after this one.

## Goals

1. **Visual refresh** across every real (non-marketing) screen a logged-in user sees — a second,
   deeper design pass on top of the one already merged, grounded in real reference material
   (Mobbin, Dribbble, Figma Community, Pinterest, the existing `Reference.pdf`), not a guess.
2. **Feature completeness audit**: every route in `AnimatedRoutes.tsx` gets checked for
   placeholder/mock/dead content and either completed or explicitly, visibly marked as what it is
   (not silently hidden) — this directly answers "there are no features in the pages."
3. **Gmail inbox**, as a real Rivly page: a message list/read view the user can actually browse,
   not just Nova-backend-only access. **Corrected via builder check**: a Gmail pipeline already
   exists (`worker/src/routes/inbox.ts`, `gmail.readonly` OAuth scope already wired via
   `includeGmail` in `googleOauth.ts`) — but it only scans for AI-extracted actionable suggestions
   (replies to send, todos), it has no message list/read UI at all. This goal reuses that existing
   connection/scope and adds the missing browse/read view on top — not a parallel integration.
   **Also found during this session's testing**: `GET /api/inbox/status` returns 500 in
   production right now — a real, pre-existing bug in this feature, to fix as part of this work.
4. **WhatsApp access**, via unofficial browser automation directly against web.whatsapp.com,
   reusing Nova's existing persistent Python+Playwright pattern (`app/backend/browser_control.py`)
   rather than adding a Node.js/`whatsapp-web.js` runtime — confirmed with the founder. Hosted
   inside Nova's existing backend (`F:\Personal Assistant\app`) on the founder's own PC, reachable
   through Rivly the same way Nova's other desktop features already are (local/cloud relay pattern
   already built for Desktop Control).

## Non-goals

- Not re-litigating the Supabase→Cloudflare migration, Google sign-in, or the `useEvents` polling
  fix — all shipped and verified this session already.
- Not building a second, parallel WhatsApp hosting path (a VPS/always-on server) — founder chose
  PC-hosted (Option A) explicitly.
- Not pursuing WhatsApp's official Business API — founder chose the unofficial, ToS-risking
  automation path explicitly, informed of the ban risk.
- Not touching `main` or the production Pages domain (`rivly-desktop.pages.dev`) until the founder
  reviews the finished branch and explicitly says push it.

## Anti-goals (would make this a failure even if it technically runs)

- A second "visual refresh" that looks the same as what's already merged — this has to be a real,
  visible step up, reference-grounded, not a token re-shuffle.
- A page that silently stays a placeholder with no visible sign it's not finished — the founder
  reads silence as "nothing changed."
- WhatsApp automation that bricks or bans the founder's real WhatsApp account without an explicit,
  informed go-ahead at the point real credentials/QR login are used (already given at the design
  level; the actual login step still needs the founder physically present to scan a QR code — not
  something I can do for them).

## Constraints

- WhatsApp Web automation needs a long-lived process holding a browser session (Puppeteer/
  Playwright-driven Chromium) — this cannot run in a Cloudflare Worker (no persistent process).
  It runs inside Nova's existing FastAPI backend process, following the same local-mode pattern
  already proven for Desktop Control (`localDesktop.ts` / `ws://127.0.0.1:8765`).
- Gmail read access (`gmail.readonly`) is already wired via `includeGmail` in `googleOauth.ts`,
  powering the existing inbox-scan feature. Founder confirmed Rivly should also take real actions
  (reply, archive, mark read) on this new inbox page, which needs `gmail.modify`/`gmail.send` —
  scopes beyond what's granted today. Anyone already connected sees a new consent screen on next
  reconnect; not silently gained.
- The visual refresh must not regress the real, merged design work already in place (typography,
  nav, avatar) — it's a deeper pass on the same system, not a rewrite.
- Preview-first: everything here lands on `riva-avatar-unification` (or a dedicated branch) and
  gets verified on the preview URL before any production push, per existing practice this session.

## Approaches considered

**Visual refresh methodology**

- **A — Recon-then-apply (recommended).** Gather concrete reference (Mobbin/Dribbble/Figma
  Community/Pinterest screenshots + patterns, same method already used for the single-app-
  consolidation palette work), produce a short visual direction doc per major page family
  (auth/onboarding, day planner/home, focus/sleep/insights, settings/profile, desktop control),
  then implement. Trade-off: real time spent gathering reference before any code changes, but
  avoids guessing at "better" and re-doing it.
- **B — Direct iteration.** Skip reference-gathering, apply design judgment directly against each
  page, use the visual-companion browser tab to show mockups before building. Faster start,
  higher risk of landing on "different" rather than "better" given the founder's stated
  dissatisfaction with the first pass that also skipped broad reference gathering.
- **Decision: Approach A.**

**WhatsApp hosting**

- Already decided by the founder: Option A, hosted in Nova's backend on their own PC, reusing the
  existing local/cloud relay architecture. (Option B, a separate always-on server, rejected —
  new cost and infrastructure to maintain.)

**Gmail integration shape**

- **A — New Worker route + frontend inbox page (recommended).** `worker/src/routes/gmail.ts`
  using the Gmail API with the user's existing Google OAuth token, a new `/mail` (or similar)
  Rivly route listing/reading messages and taking actions. Consistent with how Calendar connection
  already works end-to-end in this codebase; reuses the existing `includeGmail`-scoped OAuth
  connection and inbox-scan infrastructure rather than building a parallel integration.
- **B — Route it through Nova's backend instead**, like WhatsApp. Rejected: Gmail has a real,
  clean official API suited to a stateless serverless route — no persistent-process requirement
  like WhatsApp has, so there's no reason to add a PC-only dependency for it.
- **Decision: Approach A.** Scope needs bumping from `gmail.readonly` to include `gmail.modify`
  and `gmail.send` — founder confirmed: full actions (reply, archive, mark read), not read-only.

## What's left to the builder

- Exact visual direction per page family, grounded in the recon above — concrete tokens, spacing,
  motion, component treatments.
- Exact list of pages/features found to be placeholder or thin during the completeness audit, and
  how each gets completed or marked.
- Gmail scope addition and consent-screen re-prompt handling for already-connected users.
- Nova-backend WhatsApp service shape: new Python module under `app/backend/`, built on the same
  persistent-Playwright-session pattern as `browser_control.py`, following the existing
  service/router conventions in that codebase. Session/QR-login handling, reconnect behavior on
  WhatsApp Web UI changes, and message polling/sending shape are the builder's call.
- The Rivly-side WhatsApp UI: likely a new tab alongside Desktop Control's Commands/Assistant/
  Office/Terminals/Approvals, or its own route — builder's call, consistent with existing
  patterns.
- Order of execution: recommended — (1) completeness audit + fixes first (cheapest, most directly
  answers "no features"), (2) visual refresh, (3) Gmail, (4) WhatsApp (largest, touches a second
  codebase, needs the founder to physically scan a QR code to log in).

## Completeness audit findings (Task 4)

Every route in `AnimatedRoutes.tsx` was read in full (not grepped) and checked against the three
criteria from the task brief: (a) renders the real logged-in account's actual data, not a
mock/sample fallback; (b) every visible button/control does something when clicked; (c) a
not-yet-built capability says so visibly rather than looking like a working feature.

Context: an earlier pipeline on this same branch (`docs/superpowers/cards/*.md`, see
`_inventory.md`) already ran a page-by-page audit + fix pass across all 24 routed pages —
hand-verified data-source traces, AA-contrast fixes, dead-code removal, and in-source `FIXME`
escalations for anything found thin or mismatched. This task's pass re-read every file fresh,
confirmed the working tree matches that prior audit exactly (`git status` clean against it), and
checked the two routes that pipeline didn't cover (`/desktop/notch`, `/desktop/settings`, both
added after it). Three real bugs found during this session (events-loop, inbox 500, stale
Supabase-era tests) are already fixed on this branch (commits `22987c5`, `a15bad1`, `eae2bd3`,
`a1ff125`, `8aa4264`) and are not re-listed as findings below.

| Route | Status | Reason |
|---|---|---|
| `/app` (DayPlanner) | complete | Real hooks throughout (`useTimeBlocks`, `useTasks`, `useEvents`, Google Calendar), every button wired to a real handler. No mock fallback. |
| `/focus` | complete | Real `FocusTimerContext`/`useFocusSessions`/events-ledger wiring; setup → session → feedback flow all real. |
| `/reflect`, `/journal` | complete | Same page, three real tabs (Reflect/Journal/Thoughts) backed by `useJournal`/`useParkedThoughts`; guest state visibly locked with a sign-in CTA, not silently blank. |
| `/sleep` | complete | Real `useWinddownContext`/`useMorningBridge` wiring; guest state visibly locked. |
| `/insights` | thin-but-real | Every stat traces to a real source (no fabricated numbers — hand-verified in `docs/superpowers/cards/insights.md`). One dead control: the "Apply next week's plan →" CTA has `onClick={() => {}}` (`InsightsPage.tsx:625-626`) — no handler exists anywhere in the app. Already flagged in-source via `FIXME` and escalated in the card rather than fixed, since wiring it up is new feature work (needs a real "apply plan" feature), not a bug fix. Not re-opened as a new task here per this task's scope (record, don't build). |
| `/landscape` | thin-but-real | Seeds/trees genuinely derive from real focus-session data and never decay. One accuracy gap vs. the landing page's "patient as nature itself" copy: ambient mood genuinely regresses after an 8+ day gap (stateless trailing-7-day window, no ratchet) — already escalated via in-source `FIXME`, shared-hook-logic fix out of a contrast-only card's scope. |
| `/settings` | thin-but-real | 7 controls (Default Sound, Default Timer, Auto-fade, Voice Persona, Daily Reminder, Wind Down, Gentle Wake) write real local preferences but have zero consumers anywhere in the app (confirmed repo-wide, each already flagged with an in-source `FIXME` pointing at `docs/superpowers/cards/settings.md`) — not dead per se (the control responds and persists), but inert until the matching playback/notification/TTS features exist. Not visibly labeled as "not yet active" in the UI itself. |
| `/profile` | complete | Every stat traces to a real hook/ledger source; no fabricated data. |
| `/study` (`StudyTogetherPage.tsx`) | thin-but-real | The social claim ("Study Together") is real, not a facade, but it is D1-backed, not Supabase: `focus_rooms` lives in D1 (seeded in `worker/migrations_app/0003_revived_features.sql:58`), reached via worker routes (`worker/src/routes/focusRooms.ts`) through `api.focusRooms.{list,join,leave,heartbeat}`. There is no realtime subscription — `apps/web/src/hooks/useFocusRooms.ts` (`useFocusRooms` hook) polls every 15s with a 60s heartbeat; its own header comment explains that D1/Workers has no equivalent to Supabase's `postgres_changes` realtime, which never actually worked on production anyway. One mislabeled-content issue: all 3 "ambient sound" tracks (Lo-fi Beats/Rain & Thunder/Brown Noise) point to generic SoundHelix demo songs that don't match their labels — audio plays, content is wrong. Already flagged in-source via `FIXME`. |
| `/learn` | complete | The "curated roadmap" claim traces to a real AI-planning action (`create_learning_path`) and a real video-search call, not a fabricated feature. |
| `/desktop` | complete | Real relay/local-mode polling (`usePolled`, `cloudRelay`, `localDesktop`), real command history, real approvals/terminals panels. Deliberately public, with an in-code comment explaining why. |
| `/desktop/notch` | complete | Renders the real `RivaAvatar` and voice capture; when not running inside the desktop shell it shows a visible message ("Voice capture: desktop app only.") instead of silently pretending to work. |
| `/desktop/settings` | complete | Real approved-folders/dictionary/widget-appearance sections; shows a visible "Desktop app only." message outside the desktop shell. |

**Overall: no route is genuinely broken.** Every "thin" finding above was already caught and
honestly flagged (in-source `FIXME` + a dedicated audit card) by the prior pipeline pass on this
same branch; none require a new fix task per Step 3 of this task's brief (that step only triggers
for routes "found genuinely broken," and none were). The Settings dead-consumer controls are the
closest thing to a UX gap (a control that works but does nothing downstream) — worth a visible
"coming soon" label or removing the control until its feature ships, but that's a design/product
call for the visual-refresh pass (Task set after this one), not a bug.

**Verification debt (combined, for the merge reader):** this branch is green by test, not by
observation. Three separate deferrals sum to one gap: Task 1's live-preview check that
`/api/data/events` fires at most once on `/settings` never ran; Task 2's live 200 from
`/api/inbox/status` never ran (externally blocked by an account-wide Cloudflare 429 reproduced
against `/api/health`); and this task's reviewer took 6 of 12 "complete" route rows on the
report's word rather than independently re-checking each. Both deploy checks are cheap and should
run once the rate limit clears, before any production push (already forbidden by this plan's
Global Constraints regardless).
