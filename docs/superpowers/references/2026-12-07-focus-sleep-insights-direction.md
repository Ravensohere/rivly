# Focus / Sleep / Insights visual direction

Recon for Task 5 of the 2026-12-07 visual-refresh plan. Covers `FocusPage.tsx` and its
`FocusSetup`/`FocusSessionActive`/`FocusFeedback`/`ActiveTimerDisplay` components, `SleepPage.tsx`
and its `WinddownCard`/`SleepCheckInCard`/`MorningBridgeSettingsSection` components, and
`InsightsPage.tsx` (1111 lines, the second-largest page, data-dense: charts + stat tiles). All
claims below are from reading the actual files listed, not from the brief's summary or prior docs.

## Reference gathered

Dribbble, Pinterest, and Mobbin were all tried first, per this plan's research-bar requirement to
visit real pages rather than read WebSearch snippets. Reporting the misses, not just the hits:

- Mobbin MCP (`search_screens`) — blocked: "Mobbin MCP requires a paid plan" on every call.
- `WebFetch` on three Dribbble shot URLs (`dribbble.com/shots/18075452...`,
  `dribbble.com/shots/14795181-Sleep-Tracking-App-Card-Anatomy`,
  `dribbble.com/shots/6695731-Sleep-Tracker-App`) and one Dribbble tag page
  (`dribbble.com/tags/mobile_app_chart`) — all returned empty content; Dribbble is a client-rendered
  SPA that WebFetch's HTML-to-markdown conversion can't see through.
- `WebFetch` on a Pinterest search URL — same problem, truncated/empty.
- `WebFetch` on two Bing search-result pages — returned stale/mismatched cached results (3D-printer
  tutorials, Chrome-download pages, an Indian government SSO portal) unrelated to the query, not
  usable.

Given the design-mockup sites were unreachable, pivoted to real shipped products' own marketing/App
Store pages — still real pages fetched and read directly, not WebSearch summaries:

- **`https://ouraring.com/blog/sleep-score`** (fetched) — confirms a three-tier **status** color
  convention for sleep quality: 85+ "Optimal," 70-84 "Good," under 70 "Needs improvement," plus a
  grid of primary-metric stat tiles (Total Sleep Time, Time in Bed, Sleep Efficiency, Resting Heart
  Rate) and a "Sleep Contributors" list that flags individual elements needing attention. This is
  exactly the good/warning/critical **status** encoding the `dataviz` skill describes (fixed scale,
  reserved meaning) applied to the same "how was your sleep" question `SleepCheckInCard.tsx` and
  `InsightsPage.tsx`'s sleep chart both ask.
- **`https://www.forestapp.cc`** (fetched) — a shipped focus-timer app whose active-session state
  replaces a numeric progress bar entirely with an organic growing-visual metaphor (a tree that
  grows while you stay focused), and whose own history view is explicitly "progress you can see at
  a glance, not a dashboard" (gallery of past sessions, not a chart). Relevant precedent for
  Rivly's existing orb-based (non-numeric-bar) active-timer treatment — the genre already favors
  ambient/organic visuals over literal progress bars during a session.
- **`https://apps.apple.com/us/app/flow-focus-timer-for-productivity/id1423210932`** (fetched) — a
  shipped Pomodoro app: dark, near-black background during an active session, "dots underneath the
  timer" (one per completed session) as the progress indicator instead of a ring/bar, and a
  green-toned default accent one reviewer calls "comforting." This is useful corroboration that a
  green accent for an *in-progress, calm* state is a legitimate genre choice, not inherently wrong —
  which matters for the finding below about Rivly's own `--success` token reuse.
- `https://exist.io` and `https://www.risescience.com` (fetched) — both real pages, but their
  marketing copy doesn't describe UI visuals in enough detail to cite concretely; noted so this
  report doesn't overstate what two of the five fetches actually returned.

## Current state, verified by reading the code

### Timer/focus-session visual state — a real, systemic token-bypass, not a one-off

`FocusSessionActive.tsx` and `ActiveTimerDisplay.tsx` are two near-duplicate components (same
`FocusSessionOrb`/`TimerOrb` radial-gradient orb, same progress ring, same layout) that both render
the active-session background and orb glow entirely from `hsl(var(--success) / <opacity>)` — i.e.
the **success** token, reserved elsewhere in `index.css` (see its own long comment on
`--success`/`--success-foreground` contrast) for "good outcome," is used for the ambient glow of a
session that is merely *in progress*, not yet completed or rated. The Flow app precedent above shows
green-as-calm is a defensible genre choice, so this isn't necessarily wrong — but it is worth a
deliberate call rather than an implicit one, since it means Rivly has no token left to visually mark
*actual* completion/success distinctly from "focus session is currently running." Compare
`CompletionCelebration.tsx` (not read in depth here, but worth checking) for whether completion
reuses the same hue with no visual escalation.

More concretely, grep across every focus/sleep component in scope for the exact string
`text-[hsl(230,10%,4` turns up the same raw arbitrary-value tuple duplicating `text-muted-foreground`
in **six files, 16 occurrences**: `FocusSessionActive.tsx` (4), `FocusFeedback.tsx` (3),
`FocusSetup.tsx` (7), `MorningBridgeSettingsSection.tsx` (1), `SleepCheckInCard.tsx` (1),
`WinddownCard.tsx` (2). `ActiveTimerDisplay.tsx` — the sibling component that does near-identical
work — uses the actual `text-muted-foreground` token for the same purpose-label/remaining-time/pause-
message text. This is the same anti-pattern Task 3's direction note found and Task 4 fixed in
`DailyCheckInModal.tsx`'s `getModeColor()`: a hardcoded near-duplicate of a token value that doesn't
participate in whatever future tuning `--muted-foreground` gets, and happens to already be close but
not identical to the real token (`--muted-foreground` is `230 10% 48%` light / `210 10% 55%` dark;
the hardcoded values use `42%`/`55%` or `40%`/`60%` — close enough to look intentional, different
enough to drift).

**Recommendation:** replace every `text-[hsl(230,10%,4X%)] dark:text-[hsl(230,10%,5X%)]` occurrence
in these six files with `text-muted-foreground`. This is a pure find-and-replace, zero visual risk
(the values are already near-identical), and it's the single highest-value, lowest-risk fix in this
entire note.

### Chart/stat tile treatment — apply the `dataviz` skill's status-color rule, don't invent hues

`InsightsPage.tsx` defines its own chart colors inline (lines 411-414), independent of the token
system:

```
const primaryColor = 'hsl(235, 35%, 55%)';   // == --primary's LIGHT-mode value only, frozen
const successColor = 'hsl(165, 40%, 50%)';   // == --success's LIGHT-mode value only, frozen
const energyColor = 'hsl(45, 90%, 50%)';     // a near-duplicate of --warning (hue 38), invented fresh
const sleepQualityColors = ['hsl(var(--muted))', '#f87171', '#fbbf24', '#4ade80'];
                                              // raw Tailwind red-400/amber-400/green-400 hex
```

Two concrete problems, verified by reading `index.css`'s token values directly against these:

1. **`primaryColor`/`successColor` are frozen to the light-mode token values and never flip in dark
   mode.** `--primary` is `235 35% 55%` in light but `235 40% 62%` in dark; `--success` is
   `165 40% 50%` light but `165 45% 55%` dark. Every chart on this page (Focus Time area, Tasks
   Completed bar, Mood Rhythm bar) keeps the light-mode hue even when the rest of the app is dark —
   this is a real dark-mode bug, not just an inconsistency, confirmed by direct comparison of the
   hardcoded strings against `index.css`'s `.dark` block.
2. **`sleepQualityColors` and `energyColor` are status/semantic encodings wearing invented or raw
   Tailwind colors instead of the app's own semantic tokens.** Per the `dataviz` skill's color
   formula: "Status never follows the theme — it is a small fixed scale (good → warning → serious →
   critical) with reserved meaning... always paired with an icon + label." Poor/Okay/Good sleep
   quality *is* exactly that fixed status scale, and Rivly already has it:
   `--destructive`/`--warning`/`--success` — the same three tokens `index.css` already tunes
   per-theme with a documented comment explaining why their *-foreground pairs must stay genuinely
   dark in both themes for contrast. `energyColor`'s `hsl(45, 90%, 50%)` is a fresh, undocumented hue
   sitting 7° off `--warning`'s `38 92% 50%` for no apparent reason — it reads as the same color to
   most users but isn't the token, so it won't get whatever future contrast/theme tuning `--warning`
   gets.

The Mood Rhythm bar's `opacity: entry.hasData ? 0.6 + (entry.mood * 0.08) : 0.1` pattern (varying
opacity of one hue by value) is structurally the right idea — the `dataviz` skill's **ordinal**
job ("one hue, monotone lightness/opacity steps") is exactly this — it just needs to key off
`hsl(var(--primary))` instead of the frozen hex string, for the same dark-mode reason as above.

**Recommendation:**
- Replace `primaryColor`/`successColor` literals with `'hsl(var(--primary))'` /
  `'hsl(var(--success))'` so they track the actual CSS variable (which already flips correctly in
  `.dark`). Recharts accepts a CSS custom-property wrapped in `hsl(var(--x))` as a `stroke`/`fill`
  string directly — no new plumbing needed, other code in this same file already uses that exact
  pattern (`stroke="hsl(var(--border))"`).
- Replace `energyColor` with `'hsl(var(--warning))'` — don't invent a second near-amber hue.
- Replace `sleepQualityColors` with `['hsl(var(--muted))', 'hsl(var(--destructive))',
  'hsl(var(--warning))', 'hsl(var(--success))']` for poor/okay/good, matching the same status tokens
  `SleepCheckInCard.tsx` should use (below) so the input card and the chart that visualizes it finally
  agree on what "poor/okay/good" looks like.
- Before shipping, run this skill's `validate_palette.js`-style check conceptually: these are status
  fills on a chart surface, not a categorical identity palette, so the relevant bar is the simpler
  WCAG contrast check (the skill's `contrast(a,b)` helper), not the 8-hue CVD battery — confirm each
  token still reads at >= 3:1 against `--card` at the opacities currently used (`0.8`/`0.3`) once
  swapped in; don't assume parity with the current raw hex just because the hues are similar.
- Lower priority, not blocking: `AchievementsSection.tsx`'s bronze-tier color and
  `GoalsSection.tsx`'s emerald-tinted "complete" treatment also use raw Tailwind palette classes
  (`bg-amber-500/10`, `text-emerald-500`, etc.) rather than tokens, but both already carry `dark:`
  variants where it matters (unlike the sleep-quality case below) and achievement-tier color is
  arguably decorative/non-semantic (bronze/silver/gold), not a status encoding — flagging for
  awareness, not prescribing a fix.

### Sleep-log card treatment — a real dark-mode bug, and three disagreeing color systems for one concept

`SleepCheckInCard.tsx`'s `QUALITY_OPTIONS` (lines 14-18) hardcodes:

```
good: 'bg-emerald-100 border-emerald-300 text-emerald-700'
okay: 'bg-amber-100 border-amber-300 text-amber-700'
poor: 'bg-rose-100 border-rose-300 text-rose-700'
```

These have **no `dark:` variant at all** — confirmed by reading the full className string, unlike
every other dark-mode-aware color usage elsewhere in this same file and `WinddownCard.tsx`. In dark
mode, selecting a quality renders a light pastel chip (`emerald-100`/`amber-100`/`rose-100`
backgrounds) against the app's dark theme — a real, user-visible bug, not a style nit.

This also means the same "how was your sleep" concept is encoded three incompatible ways across the
page family: `SleepCheckInCard.tsx` (Tailwind-100/300/700 triad, no dark mode), `InsightsPage.tsx`'s
sleep chart (raw hex `#f87171`/`#fbbf24`/`#4ade80`, see above), and nothing shared between them. A
user who logs "Poor" sees one red, then later sees a different red on the chart that's supposedly
showing the same rating.

**Recommendation:** swap `QUALITY_OPTIONS`'s `color` field to the same semantic tokens used in the
`InsightsPage.tsx` fix above — e.g. `good: 'bg-success/15 border-success/40 text-success-foreground'`
(pattern already used elsewhere in this file: the "Recorded for today" state at line 62 already does
`bg-primary/15` + `text-primary`), `okay: 'bg-warning/15 border-warning/40 text-warning-foreground'`,
`poor: 'bg-destructive/15 border-destructive/40 text-destructive-foreground'`. This fixes the
dark-mode bug (these tokens already flip correctly) and makes the check-in card and the Insights
chart agree on what each rating looks like.

### WinddownCard / FocusSetup / MorningBridgeSettingsSection — covered by the systemic fix above

No additional component-specific issues found beyond the repeated `text-muted-foreground`
hardcoding already covered. `WinddownCard.tsx`'s selected/unselected pill pattern
(`bg-primary text-primary-foreground border-primary` vs `bg-secondary ... border-border`) already
follows the token system correctly for the *selected* state — only the unselected-state text color
needs the find-and-replace above.

## Summary of concrete recommendations

1. Find-and-replace `text-[hsl(230,10%,4X%)] dark:text-[hsl(230,10%,5X%)]` → `text-muted-foreground`
   across `FocusSessionActive.tsx`, `FocusFeedback.tsx`, `FocusSetup.tsx`,
   `MorningBridgeSettingsSection.tsx`, `SleepCheckInCard.tsx`, `WinddownCard.tsx` (16 occurrences, 6
   files). Zero visual risk, highest value.
2. `InsightsPage.tsx`: replace the four hardcoded chart-color literals
   (`primaryColor`/`successColor`/`energyColor`/`sleepQualityColors`) with `hsl(var(--primary))` /
   `hsl(var(--success))` / `hsl(var(--warning))` / the destructive-warning-success triad, per the
   `dataviz` skill's status-color rule. Fixes a real dark-mode bug (frozen light-mode hex) and stops
   inventing hues that already have a token.
3. `SleepCheckInCard.tsx`: replace the `QUALITY_OPTIONS` Tailwind-100/300/700 triad (no dark-mode
   variant — a real bug) with the same semantic tokens from (2), so the check-in input and the
   Insights chart that visualizes it agree.
4. Leave the active-timer orb's use of `--success` for the ambient glow as a product judgment call,
   not a bug — it matches genre convention (Flow's own green-as-calm default) — but flag that it
   leaves no distinct token for marking *actual* completion differently from "in progress"; worth a
   deliberate decision, not a silent one.
5. Lower priority: `AchievementsSection.tsx`/`GoalsSection.tsx` raw Tailwind color classes, noted but
   not prescribed a fix (already have `dark:` coverage where needed, arguably decorative).

Exact opacity/shade values beyond what's listed above are left to the builder, consistent with how
Task 3's direction note scoped its own palette decisions.
