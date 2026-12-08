# Settings / Profile visual direction

Recon for Task 7 of the 2026-12-07 visual-refresh plan. Covers `SettingsPage.tsx` (389 lines,
hosts `GoogleAccountSection`/`GoogleCalendarSection`/`InboxRadarSection` as sub-sections) and
`ProfilePage.tsx` (386 lines, stat tiles + achievements + lifetime stats). All claims below are
from reading the actual files listed and the actual commit that shipped Task 5's fixes, not from
the brief's summary or prior docs repeated uncritically.

## Reference gathered — mostly misses, disclosed honestly

Mobbin MCP (`search_screens`) was tried first, per this plan's research-bar requirement to visit
real pages rather than read WebSearch snippets: blocked with "Mobbin MCP requires a paid plan," the
same wall Task 5 hit. Dribbble/Pinterest were not retried — Task 5 already established they're
client-rendered SPAs `WebFetch` cannot see through, and nothing suggests settings/profile screens
would render any differently.

Pivoted to real fetched pages (not WebSearch summaries) for settings-list and stats/achievement
precedent. Most came back thin or unusable — reporting the misses, not just the hits, so this
doesn't overstate what was actually found:

- `https://www.notion.com` — redirected from `notion.so`; not re-fetched (see note below), content
  would be a marketing homepage, same thinness problem as the others below.
- `https://support.apple.com/guide/iphone/...` (fetched) — a table-of-contents page, no visual
  description of iOS Settings' section/card/divider treatment.
- `https://www.strava.com/athletes` (fetched) — HTTP 403, authenticated page.
- `https://m3.material.io/components/lists/guidelines` (fetched) — client-rendered, WebFetch saw
  only the `<title>` tag, no actual guidance content. Same SPA problem as Dribbble/Pinterest.
- `https://www.apple.com/ios/health/` (fetched) — marketing copy, no visual detail on stat tiles or
  achievement badges beyond naming "Activity rings."
- `https://ouraring.com` (fetched, root domain) — real content, but describes the marketing page's
  own layout (image carousels, testimonials-as-social-proof), explicitly *not* a stats/score grid —
  useful as a negative result: Oura's own homepage doesn't use the stat-tile pattern its app does.
- `https://www.headspace.com` (fetched) — no profile/stats/achievement content at all on the
  marketing homepage.
- `https://www.nngroup.com/articles/settings-page/` — HTTP 404.
- `https://support.google.com/accounts/answer/27441` (fetched) — account-creation help, not
  settings-layout documentation; no usable visual detail.
- `https://docs.github.com/en/account-and-profile/.../managing-access-to-your-personal-repositories`
  — HTTP 404.
- `https://www.todoist.com/help/articles/karma-points-and-levels-in-todoist-aBYPUbyyL` — HTTP 404
  (stale URL from a search summary, not verified before fetching).

Two fetches actually returned usable, citable content:

- **`https://ouraring.com/blog/sleep-score`** (fetched; this is the same URL Task 5 already cited —
  reused deliberately here, not re-presented as a new finding, because it's directly relevant to
  this page family too, see "stat-tile treatment" below) — confirms the three-tier status
  convention (85+ Optimal / 70-84 Good / under 70 Needs improvement) and a stat-tile grid for
  primary metrics.
- **`https://www.todoist.com/help/todoist/features/introduction-to-karma-OgWkWy`** (fetched, the
  correct current slug, found via `WebSearch` then verified by actually fetching it rather than
  trusting the search summary) — describes Todoist's karma/level view as deliberately simple: a
  current level + points + one small trend-line graph, tier badges as plain icons/symbols, no
  "elaborate graphical progress visualization." The help text's own framing: "the presentation
  appears text-based with associated icons rather than elaborate graphical progress visualization...
  simplicity and clarity over complex visual design." Useful precedent for *not* over-building
  `ProfilePage.tsx`'s `QuickStat` row into something heavier than a number + icon + label — the
  genre already favors restraint for an always-visible quick-glance stat strip, reserving richer
  treatment (multi-stat cards, trend arrows, progress bars) for a dedicated insights/dashboard view,
  which Rivly already has in `InsightsPage.tsx`.

Given how few of these resolved to anything citable, the verified-by-reading-the-code section below
carries most of this note's actual weight, consistent with how Task 5's note leaned on direct code
comparison over external references.

## Settings section grouping/card treatment — keep the structure, the look is already mostly right

`SettingsPage.tsx`'s `SettingsSection` (lines 38-54) and `SettingsRow` (56-72) wrapper components
already implement a clean, token-driven pattern: `bg-card rounded-2xl border border-border/40` with
`boxShadow: var(--shadow-soft)` for the section container, a `bg-secondary/50` header strip with the
section's icon in `text-primary`, and `divide-y divide-border/30` between rows. This structure is
reused unchanged by every section — Profile, Account, Calendar, Inbox, Appearance, Sound & Sleep,
Voice & Assistant, Notifications, Tutorial, Privacy, Legal, About — and the brief's instruction to
"keep that structure, refine its look" is consistent with what's already there: there is no
structural rework needed, this pattern is sound and should stay exactly as the container for
`GoogleAccountSection`/`GoogleCalendarSection`/`InboxRadarSection` (which the existing tests pin to
this host structure).

Two small, real inconsistencies within that otherwise-sound pattern:

1. **The page subtitle and two theme/language pill rows bypass the token system** —
   `text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]` at line 172 (page subtitle, sits on the
   plain page background) and `text-[hsl(230,10%,40%)] dark:text-[hsl(230,10%,60%)]` at lines 226
   and 266 (unselected theme-mode pill / unselected language pill, both sit on `bg-secondary`).
   **Do not blanket-replace these with `text-muted-foreground`** the way Task 5 did for
   `FocusSessionActive`/`FocusFeedback`/`FocusSetup` — Task 5's own note (and the commit that shipped
   it, `4ce6819`) explicitly *kept* this exact hardcoded pattern in
   `MorningBridgeSettingsSection.tsx`/`SleepCheckInCard.tsx`/`WinddownCard.tsx` specifically because
   it sits on `bg-secondary`, where `text-muted-foreground` fails AA contrast — a fix confirmed by a
   passing `SleepPage.test.tsx` "AA contrast fixes" suite. The two pill rows here are the same
   `bg-secondary` situation. `ProfilePage.tsx`'s own `QuickStat` component carries an inline comment
   making the same point explicit: `text-muted-foreground on flat bg-background fails AA (~4.385:1
   light); established fix token`. So: the page-subtitle instance (line 172, plain background, no
   documented AA reason) is the one open question worth a deliberate check — if `text-muted-foreground`
   passes AA there, replace it; if not, leave it as the same documented fix. The two `bg-secondary`
   pill instances should stay as-is, matching the established precedent, not get "fixed" into a
   contrast regression.
2. **Icon-tone usage is flat.** Every `SettingsSection` icon is `text-primary` regardless of what the
   section is about (Privacy's `Shield` destructive-adjacent icon, Notifications' `Bell`, Appearance's
   `Sun`) — consistent within this page, but worth noting it's a simpler, one-tone system than
   `InsightsPage.tsx`'s `INSIGHT_ICON_TONE_CLASSES` (below). That's fine for a settings list where
   every row is equally "just navigation," not a judgment call that needs to match the richer
   tone system — flagging only so a future pass doesn't "fix" it into unnecessary variety.

## Profile stat-tile treatment — explicit overlap with Task 5, not a second decision

Task 5's direction note decided `InsightsPage.tsx`'s stat-tile/chart color system: replace frozen
hex literals with `hsl(var(--primary))`/`hsl(var(--success))`/`hsl(var(--warning))` and a
destructive/warning/success triad for status encodings, per the `dataviz` skill's status-color rule.
That fix is already implemented (commit `4ce6819`, verified by reading the current file — lines
413-416 are now `hsl(var(--primary))` etc., and `INSIGHT_ICON_TONE_CLASSES` at lines 51-56 maps each
`InsightCard` tone (`primary`/`success`/`night`/`warning`) to `bg-{tone}/10 text-{tone}` using the
Tailwind `success`/`warning` colors that same commit registered in `tailwind.config.ts`).

`ProfilePage.tsx` has two separate stat-tile-shaped things, and they should be brought into that same
token vocabulary rather than re-deciding the palette:

1. **`QuickStat`** (lines 28-39, the 4-column Focus/Sessions/Tasks/Streak row under the avatar) — a
   single icon tone (`bg-primary/10` / `text-primary`) for all four stats regardless of meaning. This
   is a deliberate simplification, not a bug — it matches the Todoist precedent above (quick-glance
   strip stays plain) and differs from `InsightCard`'s multi-tone system on purpose, because this row
   is a glance strip, not a dashboard. No token change needed here beyond what's already correct
   (`bg-primary/10`/`text-primary` already use the real tokens). The label text below each number
   uses the same AA-contrast-fix hardcoded hex pattern discussed above, already documented inline as
   intentional — leave it.
2. **Lifetime Stats rows** (lines 294-350) — this is the one real finding. Three of the four icon
   chips already use registered color classes correctly (`bg-primary/10 text-primary` for Focus Time
   and Tasks Completed), but Focus Sessions and Longest Streak still use the old bracket syntax
   `bg-[hsl(var(--success)/0.1)]` / `text-[hsl(var(--success))]` and
   `bg-[hsl(var(--warning)/0.1)]` / `text-[hsl(var(--warning))]` (lines 322-323, 342-343). These
   predate the `tailwind.config.ts` change in commit `4ce6819` that registered `success`/`warning` as
   real Tailwind colors specifically so call sites like `InsightCard`'s
   `bg-success/10 text-success` could exist. **Recommendation:** replace both bracket pairs with the
   plain `bg-success/10 text-success` / `bg-warning/10 text-warning` classes, matching
   `INSIGHT_ICON_TONE_CLASSES`'s exact pattern. This is a pure syntax equivalence (same computed
   color, now that the Tailwind colors are registered) — zero visual risk, and it makes
   `ProfilePage.tsx` and `InsightsPage.tsx` use one consistent spelling for "this stat is a
   success-toned metric" / "this stat is a warning-toned metric" instead of two.
3. **`ShowcaseBadge`'s `tierColors`** (lines 55-60: bronze/silver/gold/platinum gradients using raw
   `amber-600/800`, `slate-300/500`, `yellow-400`/`amber-500`, `violet-400`/`purple-600`) is the same
   category of thing Task 5 flagged as lower-priority in `AchievementsSection.tsx`/`GoalsSection.tsx`:
   decorative tier identity (bronze/silver/gold/platinum are a fixed real-world metaphor, not a
   semantic status scale that should track `--success`/`--warning`/`--destructive`), already has no
   dark-mode problem since gradients are absolute colors with no light/dark split either way. Noted
   for awareness, not prescribed a fix, consistent with how Task 5 scoped the equivalent case.

## Summary of concrete recommendations

1. Settings page subtitle (line 172): check whether `text-muted-foreground` passes AA on the plain
   page background; if yes, replace the hardcoded hsl pair there. Leave the two `bg-secondary` pill
   rows (lines 226, 266) exactly as they are — same documented AA-fix precedent Task 5 established
   for the sleep/focus components, not token drift.
2. `ProfilePage.tsx` Lifetime Stats (lines 322-323, 342-343): replace
   `bg-[hsl(var(--success)/0.1)]`/`text-[hsl(var(--success))]` and the `--warning` equivalent with
   the plain `bg-success/10 text-success` / `bg-warning/10 text-warning` classes, now that
   `tailwind.config.ts` registers them — matches `InsightsPage.tsx`'s `INSIGHT_ICON_TONE_CLASSES`
   exactly. Zero visual risk, pure syntax cleanup.
3. `QuickStat`'s single-tone icon treatment and `ShowcaseBadge`'s tier gradients: leave as-is, both
   are deliberate/decorative, not bugs — don't import `InsightCard`'s multi-tone system into the
   quick-glance row or the badge tiers.
4. `SettingsSection`/`SettingsRow`'s card/header/divider structure: keep unchanged, it is already the
   token-driven pattern the rest of the app should look like, not the other way around.

No new chart-color or stat-tile palette decision is made here — items 2 and 3 above point at the
palette Task 5 already decided and InsightsPage.tsx already implements, applied for consistency,
not re-derived.
