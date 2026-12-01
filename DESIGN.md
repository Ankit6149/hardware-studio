# Hardware Studio — Design System

Captured from shipped code (`src/app/globals.css`, `src/ui/`, landing in
`src/app/page.tsx`). Update when the system changes; do not design against
this file alone when code and document disagree — code wins.

## World

Warm architectural engineering: drafting-paper surfaces, ink text, hairline
rules, sharp corners. Brand rule from globals: application surfaces are
sharp and architectural — every radius token resolves to `0rem`. Color is
reserved for status (emerald/amber/rose/cyan-tints in `src/ui/Badge.tsx`)
and the dark technical panel on the landing page.

## Color tokens (globals `@theme` + `:root`)

- `--background: #f3f0e8`, `--canvas: #f7f5ef`, `--surface: #fbfaf6`,
  `--surface-muted: #f1ede4`
- `--foreground / --accent: #11110f`, `--muted: #716c63`
- `--line: #d9d3c7`, `--line-strong: #c6bdad`, `--accent-soft: #e8e1d4`
- Warm slate scale remaps Tailwind slate (50 `#f8f6f0` → 950 `#11110f`);
  legacy indigo/sky utilities resolve into the same warm system.
- Landing dark panel: `#161513` / `#11110f` with `#f4f1e9` text; PCB greens
  `#26352b`, trace gold `#d9b85f`, net green `#7db098` (illustration only).

## Type

- Family: Inter → ui-sans → system stack (`globals.css` body).
- Landing display: semibold, `clamp(3.25rem, 7.2vw, 7.4rem)`, leading 0.9,
  tracking floor `-0.04em`. Section heads ~2–3rem.
- Studio: workbench titles `text-lg` semibold; card titles 13px semibold
  sentence case (`src/ui/Card.tsx`); micro-labels 10–11px.
- Numerals in data (counts, hashes, measurements) use `tabular-nums`.
- Mono is for code and file data only, never for labels or buttons
  (`.hs-app button.font-mono` is remapped to inherit).

## Components (`src/ui/`)

- `Button`: primary = ink fill; secondary/outline = surface + slate border;
  danger = rose-700. 120ms state transitions, `active:translate-y-px`
  press feedback, visible focus ring `slate-500/60`.
- `Badge`: sharp label, 10px semibold, tinted status variants; `accent` is
  ink-filled. Status colour always pairs with text, never colour alone.
- `Card`: surface bg, 1px slate-200 border, whisper shadow
  (`0 1px 2px rgba(17,17,15,0.035)` in `.hs-app`). Border carries elevation;
  no border-plus-wide-shadow ghost cards.
- `motion` primitives in `src/ui/motion.tsx`: `Reveal` (landing sections),
  `ViewTransition` (studio view switches).

## Motion

- One easing: `cubic-bezier(0.16, 1, 0.3, 1)` (`--hs-ease-out`, `HS_EASE`).
- Durations: feedback 120ms, state 180–250ms, view 320ms max in Operate
  surfaces. Exit faster than entrance. No bounce/elastic.
- Focal moment (landing only): hero PCB traces draw themselves
  (`.hs-trace`, `pathLength=1` dash, 1.8s) and vias land as traces arrive.
- Studio continuity: lifecycle active pill slides (`layoutId`), progress
  bar scales from the left, view content settles 4px/180ms.
- `prefers-reduced-motion`: spatial movement removed, traces render drawn,
  opacity/state feedback kept. Every animation ships this path.

## Browser surfaces (already themed in globals)

Selection `#ddd2be`, focus-visible outline `#746957`, 7px warm scrollbars,
`accent-color` ink on form controls, tap-highlight transparent.

## Modes

- Landing: Persuade — one authored moment, quiet around it.
- Studio: Operate — scanability, consistency, real engineering truth first;
  brand shows in precise details, motion explains state only.
