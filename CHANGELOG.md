# Changelog

All notable changes. Dates are commit dates on `master`.

## Unreleased

- Real-browser verification: KiCad BOM import -> parse -> hash-freeze
  proven end-to-end in Edge via CDP against the production build.
- Studio screenshots in docs/screenshots regenerated from the real app.

## 2026-12-01

- Motion system on the `motion` library: landing PCB traces draw in,
  lifecycle active pill + evidence progress, 180ms view transitions,
  full prefers-reduced-motion paths. DESIGN.md captured.
- Merged 492 upstream convergence commits; record workbenches live on
  path routes /studio/import, /studio/build-test-pack, /studio/bridge,
  /studio/builder with lifecycle rail and record inspector in shell.
- Record spine: frozen SHA-256 revisions, ECO changes, builds, units,
  firmware stamps, gated test evidence (no evidence, no pass).
- Fail-closed importers: KiCad BOM/CPL/netlist/board, DXF, STEP, STL,
  supplier BOMs; ERC, Gerber-pack, board-enclosure fit checks;
  factory-pack readiness; OpenCascade STEP, GLB, Gerber, board viewers.
- Builder Mode: ESP32-C3 blocks -> KiCad netlist + BOM + enclosure DXF
  + PlatformIO firmware skeleton (labelled review-before-flashing).
