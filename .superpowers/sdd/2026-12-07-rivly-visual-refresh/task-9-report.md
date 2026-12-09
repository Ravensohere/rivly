# Task 9 report — Desktop Control page family recon

Status: DONE
Commit: 1753d612767660502d753a8236b4bfef454ae137
Follow-up fix commit (post-review): see bottom of this report.

## Files read

- `apps/web/src/pages/DesktopControlPage.tsx` (413 lines)
- `apps/web/src/components/desktop/AssistantPanel.tsx` (447 lines)
- `apps/web/src/components/desktop/RemoteConsole.tsx` (479 lines)
- `apps/web/src/components/desktop/OfficePanel.tsx` (872 lines)
- `apps/web/tailwind.config.ts` (confirmed `font-mono: ['DM Mono', 'monospace']` already
  registered but unused on this page)

## URLs fetched (WebFetch, not WebSearch summaries)

1. `https://ui.shadcn.com/docs/components/command` — usable. Command-palette pattern (input,
   grouped items, `CommandShortcut` keys set apart via `text-xs tracking-widest
   text-muted-foreground`) — directly relevant since this app's `Button`/`Input` are already
   shadcn primitives. Note: an earlier draft of the direction note misstated this component as
   monospace by default; it is not (no `font-mono` in the shipped component). Corrected post-review
   — see bottom of this report.
2. `https://www.raycast.com` — usable. Dark/glass command-palette aesthetic, shortcut chips as
   the keyboard-first visual grammar.
3. `https://warp.dev` — usable. Dark terminal marketing page, monospace for all code/config,
   color-coded status chips. Confirms existing `bg-black/80`/diff coloring in `RemoteConsole.tsx`
   is already the right convention.
4. `https://linear.app` — usable, as a contrast reference (deliberately avoids dev-tool
   signifiers on its own marketing page; used to argue Desktop Control should lean the other way).
5. `https://iterm2.com` — thin/unusable: static marketing HTML, no real visual/CSS detail
   surfaced. Disclosed honestly in the note rather than omitted.

4 of 5 fetches returned usable content — better hit rate than Tasks 5/7, which hit Mobbin
paywalls and Dribbble/Pinterest SPA walls. Did not re-attempt Mobbin/Dribbble/Pinterest here since
those failure modes are already established and nothing suggests dev-tool content would render
differently through the same WebFetch limitation.

## Deliverable

`docs/superpowers/references/2026-12-07-desktop-control-direction.md` — direction note covering:

- Explicit "same app vs. its own thing" framing per the brief's requirement: keep structural/color
  tokens, card language, avatar, pill buttons shared with the rest of Rivly; allow monospace
  (`font-mono`, already registered, currently unused) and chip-shaped status/shortcut treatment to
  diverge for command text, terminal output, diffs and pane/approval status, since that's the genre
  signal the fetched references (shadcn Command docs, Raycast, Warp) actually use.
- Explicit scoping: `AssistantPanel.tsx` (already its own designed chat system) and
  `OfficePanel.tsx` (already matches the rest of the app's card language) get no recommended
  changes — only `DesktopControlPage.tsx`'s command tab and `RemoteConsole.tsx`'s terminal/pane/
  approval surfaces do.
- Four concrete, low-risk recommendations (apply `font-mono` to command/terminal/diff text; turn
  status dot+label pairs into discrete chips using existing semantic color tokens; leave
  Assistant/Office panels and the existing terminal/diff coloring untouched). No new color
  palette introduced.

No code changes made — this was a recon/docs-only task per the brief.

## Post-review correction (second commit)

`task-9-review.md` flagged one Important finding and one Minor finding:

1. **Important** — the note claimed shadcn's `CommandShortcut` is monospace by default. False: its
   real default className is `ml-auto text-xs tracking-widest text-muted-foreground`, no
   `font-mono` anywhere in the shipped component. Fixed by rewriting both the shadcn bullet in
   "Reference gathered" and the `font-mono` recommendation in "Allowed, and good, to diverge" to
   state the real className and make clear the `font-mono` recommendation rests on the Warp
   precedent alone, not on shadcn.
2. **Minor** — the note said `OfficePanel.tsx` has "eleven `SectionCard` widgets"; the real count
   is ten `SectionCard` instances plus `SuggestionsTray` (a separate imported component, not a
   `SectionCard`). Fixed both occurrences (the file-summary line at the top and the "Keep shared"
   bullet) to say "ten `SectionCard` widgets ... plus `SuggestionsTray`."

Both fixes are text-only corrections to
`docs/superpowers/references/2026-12-07-desktop-control-direction.md`; no recommendation changed —
the review explicitly confirmed the `font-mono` recommendation stands on the Warp precedent and the
`OfficePanel.tsx` miscount didn't change that section's conclusion either way.
