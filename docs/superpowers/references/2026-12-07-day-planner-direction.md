# Day Planner / Home visual direction

Recon for Task 3 of the 2026-12-07 visual-refresh plan. Covers `DayPlanner.tsx` (1013 lines, the
primary post-login surface), its task-list components, `DailyCheckInModal.tsx`, `DateSelector.tsx`,
and `DayPlannerAvatar.tsx`. All claims below are from reading the actual files listed, not from the
brief's summary or prior docs.

## Reference gathered

- `Reference.pdf` (repo root) — read directly, all 12 pages. It is a task-manager mobile kit:
  dark-neutral surfaces, one orange accent. Each task card carries **two chips on one row**: a
  tinted category chip (e.g. "UI/UX Design", "Development") on the left and a colored priority chip
  (High/Medium/Low) on the right — these are visually distinct axes, never merged into one chip.
  Cards also show an avatar stack with a "+N" overflow count, a due-date line, and on the project
  card a progress bar ("12/23 Task Completed · 52%"). The empty state ("Team Tasks — No task
  assigned" / "Create and assign tasks to people") pairs its message directly with a big circular
  orange "+" button in the same card, not a separate, disconnected control.
- `docs/superpowers/specs/2026-11-28-single-app-consolidation-design.md` — read directly (not just
  cited secondhand). Its design-direction section calls `Reference.pdf` "a task-manager kit" with
  "card-based task list with priority chips (High/Medium/Low), a progress bar/ring... orange accent
  on white/dark neutral backgrounds," and sets the standing direction: rebalance Rivly's current
  near-uniform indigo wash toward mostly neutral/glass surfaces with one or two accents used
  deliberately, not as a wash.
- WebSearch: "task manager app UI design priority tag chips task card dribbble 2025" and "day
  planner daily check-in mood energy plan card UI mobile app design" — confirmed the pattern in
  `Reference.pdf` is the current mainstream convention (category chip + priority chip as separate,
  color-coded elements on a card), and that check-in flows elsewhere (ZoBud, Thruday) use the same
  mood/energy-tap-then-card-plan shape DailyCheckInModal already follows.

## Current state, verified by reading the code

### Task card treatment — there is no task card today

`apps/web/src/components/planner/TaskItem.tsx` renders every unlinked task as a flat row, not a
card: `rounded-xl bg-card` row, a circular checkbox, the title, and a single 2px color dot on the
far right (`tagColors[task.tag]`, from `--block-*` tokens). That is the entire visual vocabulary.

Verified against the `Task` type usage in `DayPlanner.tsx` (`handleAddTask`, lines 389-432) and
`SmartReschedule`/`AddTaskDialog`: tasks carry a `priority?: 1|2|3` field that is captured on
creation and used by the reschedule logic, but **`TaskItem.tsx` never reads `task.priority` at
all** — there is no priority chip, no priority color, no due-time display, and no distinction
between "this is a category tag" and "this is urgency." The single dot is doing tag-color duty
only.

This is the clearest gap against `Reference.pdf`, whose entire card format is organized around
exactly the two-chip (category + priority) pattern this component is missing one half of.

**Recommendation:** add a priority indicator to `TaskItem` using tokens that already exist in
`apps/web/src/index.css` rather than new colors — `--destructive` for priority 1, `--warning` for
2, `--muted-foreground` for 3 — kept visually separate from the existing tag dot (which should stay
on the `--block-*` scale it already uses). Do not reuse `--block-*` for priority: those tokens are
the category axis (`CategoryChips.tsx`'s `taskTagOptions`) and Reference.pdf itself always keeps
category and priority as two distinct chips, never one merged color. Keep the Flow view's row
compact (speed matters there — it's the daily-use view); the richer card treatment with visible
priority/tag chips and due time is a better fit for whatever "Plan" grouped view ships, so the two
views stay visually differentiated by density, matching the existing `viewMode: 'flow' | 'plan'`
split in `DayPlanner.tsx`.

### Priority/tag color coding — two systems already exist, but overlap once priority is added

`index.css` already defines a 6-color category scale (`--block-sage/lavender/peach/sky/mint/rose`,
lines 97-108) shared between time-block colors (`blockColorOptions`) and task tags (`tagColors` in
`TaskItem.tsx`, `taskTagOptions` in `CategoryChips.tsx`). That overload (same token set standing in
for two different concepts: "this block is a Focus block" vs "this task is Work-tagged") already
exists today and is out of scope to fix here, but it means priority must NOT be added as a 7th
`--block-*` hue — doing so would make an already-crowded rainbow harder to parse and would violate
the consolidation doc's explicit "one or two accents, not a wash" direction. Priority should stay on
the semantic scale (`--destructive`/`--warning`/`--muted-foreground`) that's unambiguously about
severity, not category, in the rest of the app (e.g. `BlockDetailSheet`'s "Active" badge already
uses `--accent-warm` for status, a precedent for a dedicated token per semantic axis).

### Check-in modal's card-based plan view — already close, two concrete inconsistencies

`DailyCheckInModal.tsx` step 4 (lines 313-385) already renders a card-per-plan-item list (Needle,
Maintenance, Recovery), color-differentiated by role, each with an icon, label, description, and a
duration pill — structurally this is already the Reference.pdf card pattern (icon/label row + a
pill on the right), just lower-contrast. Two things don't match the rest of the design system,
found by reading the file directly:

1. The cards use ad hoc Tailwind opacity classes (`bg-primary/10`, `bg-secondary/60`, `bg-muted/40`)
   instead of the `.card-elevated` / `.card-soft` utility classes already defined in `index.css`
   (lines 309-320), which carry the app's actual blur + shadow treatment. As written, these plan
   cards are flatter than every other card surface in the app.
2. `getModeColor()` (line 29) returns raw Tailwind palette classes — `text-rose-400`,
   `text-amber-400`, `text-emerald-400` — instead of the HSL custom-property tokens
   (`hsl(var(--destructive))`, `hsl(var(--warning))`, `hsl(var(--success))`) every other status
   color in the app uses. Those tokens are specifically tuned per-theme (see the long comment on
   `--success`/`--warning` in `index.css` about foreground contrast in both light and dark), and
   this file bypasses that tuning entirely — it's the one place in the file that doesn't participate
   in dark-mode parity the rest of the token system was built for.

**Recommendation:** swap both to the existing token system (`.card-elevated`/`.card-soft` for the
card shells, `hsl(var(--destructive/--warning/--success))` for the mode label) — this is a
near-zero-cost fix since the tokens already exist and already carry the intended contrast behavior.

### Empty-state treatment (new user, first impression) — points at the wrong primitive

`TimelineView.tsx`'s `EmptyState` (lines 292-367) is the actual first-impression screen: it shows
whenever blocks, tasks, completed tasks, and events are all empty, which is exactly the state of a
brand-new account. Verified by reading the condition and the component:

- Copy is **time-block-specific**: "Your day awaits" / "Gently create your first time block to
  begin shaping your rhythm." But reading `DayPlanner.tsx`'s own entry points, tasks — not blocks —
  are the primary first action: the global `'Q'` hotkey (lines 86-107) opens `AddTaskDialog`
  directly, and `FloatingActionButton`'s two actions are `onAddTask`/`onAddBlock` with task listed
  first. A first-time user's empty state is telling them to do the secondary thing.
- The empty state has **no actionable control of its own** — just a decorative floating orb, text,
  and a scroll-hint dot. The only real affordance is the `FloatingActionButton`, which renders
  separately, lower in the page tree, with no visual link back to the empty-state message. Compare
  to `Reference.pdf`'s own empty state, where the "no tasks" message and the big circular "+" button
  live in the same card — the call to action is co-located with the explanation of why it's needed.

**Recommendation:** change the copy to lead with tasks ("Nothing on your plate yet" or similar,
task-first language), and either add a direct CTA inside `EmptyState` that opens `AddTaskDialog`
(the component would need an `onAddTask` prop threaded from `DayPlanner.tsx`, which already owns
`setShowAddTask`), or at minimum animate/point toward the FAB so the connection is visible. Check
`FirstActionNudge type="add-task"` (already wired in `DayPlanner.tsx`) before changing this — it
likely already nudges toward the FAB, so avoid stacking two "add a task" prompts that fight each
other on the same first screen.

### DateSelector — already matches the target direction, no changes needed

`DateSelector.tsx`'s selected-date pill already uses `var(--gradient-indigo)` with a soft glow
shadow and a spring transition (lines 122-126) — this is the single deliberate accent against
otherwise neutral tiles (muted-foreground text, a subtle today-dot, a subtle event-dot), which is
exactly the "one accent, not a wash" pattern the consolidation doc calls for. Worth treating as the
existing reference example when adding priority chips elsewhere, rather than redesigning it.

## Summary of concrete recommendations

1. `TaskItem.tsx`: add a priority indicator (`--destructive`/`--warning`/`--muted-foreground`),
   kept visually distinct from the existing tag dot (`--block-*` scale stays category-only).
2. Do not add a 7th `--block-*` hue for priority — use the semantic severity tokens instead.
3. `DailyCheckInModal.tsx`: swap ad hoc `bg-*/NN` plan-card backgrounds for `.card-elevated`/
   `.card-soft`, and swap `getModeColor()`'s raw Tailwind classes for the existing
   `--destructive`/`--warning`/`--success` HSL tokens, for dark-mode parity with the rest of the app.
4. `TimelineView.tsx`'s `EmptyState`: change copy from time-block-first to task-first language, and
   give it a direct CTA (or a visible link to the FAB) rather than leaving the action disconnected
   from the message — check for overlap with the existing `FirstActionNudge` first.
5. Leave `DateSelector.tsx` as-is; it's already the model example of the target direction.

Exact token values beyond what's listed above (e.g. priority chip background opacity, whether the
Plan-view task card adopts `.card-glass` or `.card-soft`) are left to the builder, consistent with
how the consolidation doc scoped its own palette decisions.
