# Task 1 report — Recon: Auth/Onboarding page family

**Status:** DONE

**Initial commit:** `11042ac8cd26275a7e2a322f1f54ccdc239bf709`
**Correction commit (per review):** see end of this report.

## What was done

- Read `Reference.pdf` (repo root) directly and verified the single-app-consolidation spec's description of it: a task-manager UI kit — card-based task rows with priority chips (High/Medium/Low), a project progress bar + circular progress ring, a 5-icon bottom nav (Home/Projects/Calendar/Messages/Settings), orange as the sole accent on white/dark-neutral backgrounds.
- Read `apps/web/src/pages/LoginPage.tsx`, `SignupPage.tsx`, `OnboardingPage.tsx`, and `apps/web/src/index.css` to ground the note in what actually exists (not generic advice). Found LoginPage is already closest to target tone; SignupPage differs on card proportions, PNG logo, and lack of staged animation (see correction below re: the radial wash, which it already shares with LoginPage); OnboardingPage's step-transition wrapper has no animation of its own (relies on each step's internal motion props).
- Performed real web research (URLs and what was found at each are listed in the note's "Research performed" section):
  - WebSearch: "Dribbble calm AI companion app onboarding sign up screen design 2025" and "Mobbin onboarding flow wellness app calm warm minimal" and "Figma community sign in sign up UI kit calm wellness personal AI" — search only, surfaced candidate pages.
  - WebFetch `https://mobbin.com/explore/screens/87722e79-f6bc-49df-a09b-5f0eebb52a1a` — Mobbin's detail pages are gated for unauthenticated fetch; got only a thin stub, noted as a dead end rather than inventing detail.
  - WebFetch `https://screensdesign.com/articles/calm-onboarding-design/` — real content on Calm's onboarding (gradient background, full-bleed + overlaid card, unhurried transitions, reduced-motion testing).
  - WebFetch `https://goop.so/figma` (Meadow UI kit) — real content on a calm, non-SaaS Figma kit (one accent color, neutral palette, every interactive state drawn, modular personal-app layouts).
  - Pinterest was not queried directly — noted in the note why (no useful access pattern beyond generic WebSearch, and the two fetches above already gave concrete citable findings).
- Wrote the direction note at `docs/superpowers/references/2026-12-07-auth-onboarding-direction.md` covering layout (card-centered, not full-bleed), color (keep `--gradient-calm`, reserve `--accent-warm` for non-auth use, indigo stays the auth identity), motion (stage SignupPage's entrance like LoginPage's; give OnboardingPage's step wrapper its own consistent enter/exit instead of relying on per-step motion props), 3 concrete references with one line each on what to take/not take, and an "open items" list for implementers (SignupPage's PNG logo, Mobbin's gated detail pages).
- Committed the note.

## Note on `git add -f`

`docs/` is gitignored at the repo root (`.gitignore:170`, "Internal planning/handover docs"), so committing this exact brief-specified path required `git add -f` on this one file. Per review, this matches the existing `.superpowers/sdd/.gitignore` override convention and is expected, not an open concern — not re-flagging it in future reports in this family.

## Correction (post-review)

Review (`task-1-review.md`) found one Important issue: the note and this report both originally claimed SignupPage.tsx has "no radial wash." That was wrong — `SignupPage.tsx:35-42` has the identical two-blob radial-gradient wash as `LoginPage.tsx:75-82`, byte-for-byte. Verified again directly against both files. Fixed in the direction note:
- "What exists today" now states SignupPage already shares the wash with LoginPage, and lists what *actually* differs (card proportions `max-w-md`/`p-6 sm:p-8` vs. Login's `max-w-sm`/`p-6 sm:p-10`, PNG logo vs. inline mark, unstaged vs. staged entrance animation).
- The Layout direction section no longer implies the wash needs adding to SignupPage — only proportions and logo need to change.

Also addressed the review's 2 Minor findings:
1. Reframed the `git add -f` note above from "concern" to expected/non-issue, per the review's correction.
2. The Reference.pdf description now states explicitly in the note that it was confirmed by direct read of the rendered PDF pages/images, not inferred from filename or spec text — this was already true in Task 1's execution, just not stated precisely enough in the note's wording.

Direction note corrected and committed as a second commit on top of `11042ac8cd26275a7e2a322f1f54ccdc239bf709` (hash below, not amending the original).
