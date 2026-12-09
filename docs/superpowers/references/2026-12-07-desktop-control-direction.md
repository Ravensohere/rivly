# Desktop Control visual direction

Recon for Task 9 of the 2026-12-07 visual-refresh plan. Covers `DesktopControlPage.tsx` (413
lines; already had some refresh touches land during this session's earlier bug-fixing work — the
AA-contrast hex-literal pattern, the tab strip, `CommandRow`/`STATUS_STYLE`), `AssistantPanel.tsx`
(447 lines; chat thread with Flowzo-orange styling, explicitly its own visual system per its own
doc comment), `RemoteConsole.tsx` (479 lines; exports `TerminalsPanel`/`ApprovalsPanel`/`usePolled`,
includes `PaneView`'s live output/git-diff panes and the `bg-black/80` terminal block), and
`OfficePanel.tsx` (872 lines; ten `SectionCard` widgets — check-ins, calendar, tasks, focus,
lists, skills, memory — plus `SuggestionsTray`, a separately imported component rendered alongside
them, already using the shared card language consistently).

## Reference gathered — real fetched pages, same bar as prior tasks

Per this plan's standard, visited real pages with `WebFetch` rather than relying on `WebSearch`
summaries. Unlike Tasks 5/7 (which hit mostly dead ends on Mobbin/Dribbble/Pinterest), this topic —
command palettes, terminals, dev tools — has real, fetchable marketing/docs pages, and four of five
fetches returned genuinely usable content:

- **`https://ui.shadcn.com/docs/components/command`** (fetched) — the component this app's UI
  kit is already built on (`Button`/`Input` throughout `DesktopControlPage.tsx` are shadcn
  primitives). Confirms the documented `Command` pattern: `max-w-sm rounded-lg border` container,
  a prominent `CommandInput` with placeholder search text, grouped `CommandItem`s separated by
  `CommandSeparator`, and `CommandShortcut` rendering keyboard shortcuts (`⌘P`, `⌘B`, `⌘S`) set
  apart from body text via its actual default className, `ml-auto text-xs tracking-widest
  text-muted-foreground` — small, letter-spaced, muted, but **not monospace**; the shipped
  component carries no `font-mono` anywhere. So this source supports "shortcuts get visually set
  apart from body text," but is not itself evidence for a monospace convention — the `font-mono`
  recommendation below rests on the Warp precedent alone, not on this source. Theme-aware via the
  same CSS-variable tokens the rest of this app already uses, so adopting its grouped/separated
  structure costs nothing in a separate palette.
- **`https://www.raycast.com`** (fetched) — dark, high-contrast, glass-morphism command-palette
  aesthetic; keyboard shortcuts rendered as discrete pill/key shapes (`⌘` `⌥` `⌃`), monospace used
  specifically for shortcuts and technical snippets while body copy stays sans-serif. The
  keyboard-first visual grammar (shortcut chips, not prose, as the primary way of showing "how to
  trigger this") is the single most transferable idea here.
- **`https://warp.dev`** (fetched) — terminal product's own marketing page: dark backgrounds,
  monospace for all code/config content, line-numbered blocks, and — relevant to `RemoteConsole.tsx`
  specifically — color-coded status chips (queued/working/waiting/shipped) rendered as small
  filled/outlined/partial shapes rather than colored text alone. Confirms the existing
  `bg-black/80 text-green-300` terminal block in `PaneView` (RemoteConsole.tsx:326-335) and the
  green/red/sky diff-line coloring in `DiffText` (lines 392-410) are already the right genre
  convention, not something to soften toward the calm-companion palette.
- **`https://linear.app`** (fetched) — useful as a *contrast* reference, not a match: Linear is
  "purpose-built" and dev-adjacent but deliberately avoids terminal/command-palette visual signifiers
  on its own marketing surface, favoring neutral tones and plain information hierarchy. It reads as
  evidence for how far *not* to lean into dev-tool signifiers if this page were closer to a project
  dashboard — it isn't; Desktop Control has a literal command input, terminal panes and git diffs, so
  the brief's instinct to go more dev-tool here (not toward Linear's restraint) is correct.
- **`https://iterm2.com`** (fetched) — thin result, disclosed honestly: a static marketing page with
  no real CSS/visual detail surfaced by `WebFetch` (nav links, a download button, a one-line product
  description). No usable findings from this one.

## How much "the same app" vs. its own thing

This page family should read as **the same app wearing work clothes** — not a different product,
and not maximalist hacker-aesthetic either. Concretely:

**Keep shared with the rest of Rivly (non-negotiable):**
- The avatar (`RivaAvatar`), `PageTransition`, rounded-pill buttons/inputs, `rounded-2xl`/`rounded-3xl`
  card radii, the `border-border`/`bg-card` token vocabulary, and the AA-contrast hex-literal pattern
  already applied across this page. These are the app's identity; removing them would make this feel
  like an embedded third-party tool, which the brief does not ask for.
- `OfficePanel.tsx`'s ten `SectionCard`s are already visually identical to the rest of the app's
  card language (same `SectionCard` import used in desktop-settings elsewhere) — correctly so. Office
  is "do normal assistant things, just from a control-surface tab," not a dev-tool surface itself.
  Nothing here should move toward a terminal aesthetic.

**Allowed, and good, to diverge (this is the "work clothes" part):**
- `font-mono` (`DM Mono`, already registered in `tailwind.config.ts:19` but unused on this page) for:
  the command input placeholder/value in the Commands tab, `CommandRow`'s `command_text`, pane
  call-signs, and all terminal/diff output in `RemoteConsole.tsx`. This is the single highest-leverage
  change from the reference pull — Warp's marketing page treats monospace as the signal that "this
  is a literal, typed thing," which is exactly what command text, shell output and diffs are, and
  plain commands elsewhere in the app (chat, tasks, memory) are not. (This is not a claim that
  shadcn's own `CommandShortcut` is monospace — it isn't, see above; the justification here rests on
  the Warp precedent alone.)
- Shortcut/status chips in the Raycast style for the Commands tab and `TerminalsPanel` — small,
  discrete, monospace-leaning badges — rather than plain colored text, for things like pane status
  (`running`/`idle`) and command status (`Pending`/`Running`/`Done`/`Failed`). `STATUS_STYLE` and
  `STATE_STYLE` already carry the right semantic colors; this is a presentation tweak (chip shape),
  not a new color decision.
- The existing `bg-black/80` terminal block and git-diff coloring (green/red/sky) stay exactly as
  they are — Warp's reference confirms this is the correct genre convention, not a thing the
  calm-companion palette should overwrite.

**Should not diverge:**
- `AssistantPanel.tsx` is explicitly its own designed system already (Flowzo-orange, white cards,
  pastel side-bars — see its own doc comment at line 59-61) and is chat, not command-palette/terminal
  territory. Leave its palette alone; nothing from this recon argues for changing it, and doing so
  would be scope creep past what Task 9's brief asks for.
- Don't adopt Raycast's glass-morphism/blur effects or Warp's dark-mode-only marketing palette
  wholesale — this page still needs to work in both themes like the rest of the app, and a
  permanently-dark "terminal mode" would be the one way this page family could stop feeling like
  Rivly. Monospace type and chip-shaped status/shortcuts carry the dev-tool signal on their own
  without needing a dark-only palette.

## Summary of concrete recommendations

1. Apply `font-mono` to: the Commands-tab `Input` (value/placeholder), `CommandRow`'s
   `command_text` span (DesktopControlPage.tsx:366), pane call-signs and the `/panes/.../send`
   input placeholder, and all terminal output / git diff text already rendered inside
   `bg-black/80` blocks in `RemoteConsole.tsx`. Zero color changes — pure typography.
2. Restyle `STATUS_STYLE`/`STATE_STYLE`/`RISK_STYLE` dot+label pairs (currently a colored dot plus
   small-caps text) as small chip/badge shapes — same semantic colors, same tokens, just a more
   discrete "this is a status signifier" shape per the Raycast/Warp reference, applied to
   `CommandRow`, `TerminalsPanel`'s pane rows, and `ApprovalsPanel`'s risk badge.
3. Leave `AssistantPanel.tsx` and `OfficePanel.tsx` untouched visually — they are correctly aligned
   with, respectively, their own already-decided chat aesthetic and the rest of the app's card
   language; this recon found no reason to touch either.
4. Leave the terminal (`bg-black/80 text-green-300`) and diff (`DiffText`) coloring exactly as-is —
   confirmed as the right genre convention by the Warp reference, not a thing to soften.

No new color palette is introduced. The direction is: borrow typography and status-chip shape from
the command-palette/terminal genre (via `font-mono`, already a registered but unused token) while
keeping every structural/color token this page already shares with the rest of the app.
