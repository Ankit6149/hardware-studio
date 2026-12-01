# Hardware Studio — Product Context

Durable context for design and build decisions. Written from shipped
behaviour and the locked product direction; update when direction changes.

## Purpose

One platform where a complete hardware product is defined, frozen, built,
tested, flashed, changed, and released — across electronics, PCB,
mechanical, firmware, validation, and manufacturing — without losing
which revision, files, and evidence belong together.

## Users

- Solo founders and 2–10 person hardware teams shipping real boards,
  working in KiCad/Altium, Fusion/Onshape/SolidWorks, PlatformIO/ESP-IDF.
- Beginners building simple products from guided reference blocks.

## Positioning (two doors, same house)

- **Builder Mode:** compose tested reference blocks; the app generates real
  KiCad netlists/BOMs, firmware projects, and verified DXF/STEP inputs.
- **Bring Your Files:** import specialist-tool outputs (BOM, CPL, Gerber,
  netlist, board, STEP, GLB, STL, DXF, firmware) — never re-type a design.
- **The Record is the product:** immutable hash-pinned revisions, builds,
  serialized units, gated test evidence, changes with retest scope, and a
  fail-closed factory pack. Editors/viewers serve the record.

## Non-goals (until pulled by wedge users)

- Replacing KiCad/Fusion-class authoring engines in the near term.
- Cloud collaboration, marketplace, and social/community features.
- Any surface that displays guessed data as engineering truth.

## Quality bar

Match production tools (KiCad, Fusion, Altium, Duro) on trust:
fail-closed checks, proven units, exact file hashes, no invented MPNs,
geometry only from real files or real engines (OpenCascade).
Green means: lint 0 errors, typecheck, full Vitest suite, production build.

## Surfaces (Operate mode — precision and restraint over expression)

- Lifecycle rail: Define → Freeze → Build → Test → Flash → Release,
  status derived from records; legacy studios grouped underneath during
  migration.
- Overview workbenches: Builder Mode, Import & Freeze, Build/Test/Pack,
  Device Bridge. Incumbent identity: warm architectural system captured in
  `DESIGN.md` (drafting-paper surfaces, ink text, sharp corners,
  Inter/system stack, `src/ui/` primitives); one card shell per task;
  blockers inline and clickable; status colour only, no decoration.
