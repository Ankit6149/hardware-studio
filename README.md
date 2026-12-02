<div align="center">

<img src="public/hardware-studio-mark.svg" width="76" alt="Hardware Studio logo" />

# Hardware Studio

### Frozen revisions. Recorded builds. Evidence you can trust.
### One local-first workspace for taking real hardware from design files to a factory pack.

**An experimental engineering workspace by [Ankit Bhardwaj](https://github.com/Ankit6149)**

[Landing page](https://hardware-studio.vercel.app/) · [Workspace](https://hardware-studio.vercel.app/studio) · [Product README](PRODUCT.md) · [Diagnosis & restructure](docs/research/HARDWARE_STUDIO_PRODUCT_DIAGNOSIS_AND_RESTRUCTURE.md) · [Status](docs/CURRENT_STATUS.md) · [Roadmap](docs/ROADMAP.md)


[![GitHub stars](https://img.shields.io/github/stars/Ankit6149/hardware-studio?style=flat)](https://github.com/Ankit6149/hardware-studio/stargazers)
[![License: MIT](https://img.shields.io/github/license/Ankit6149/hardware-studio?style=flat)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/Ankit6149/hardware-studio?style=flat)](https://github.com/Ankit6149/hardware-studio/commits/master)
[![Live demo](https://img.shields.io/badge/demo-live_on_Vercel-black?style=flat)](https://hardware-studio.vercel.app/studio)

**Try it now - no install:** [hardware-studio.vercel.app/studio](https://hardware-studio.vercel.app/studio)
Drop a KiCad BOM CSV into Import & Freeze and freeze your first revision.
If this saves you from one wrong-revision fab order, a star helps other
hardware builders find it.

</div>

---

> [!IMPORTANT]
> Hardware Studio is in active development. The Import→Freeze→Build→Test→Pack
> loop, format parsers, checks, STEP/GLB/Gerber viewers, and Builder are real
> 1,000+ automated tests, with import-parse-freeze verified end-to-end in a real browser (below). Native schematic/CAD editing and
> fabrication-order submission are still in progress. Outputs require
> qualified engineering review before manufacturing.

## What this is

Hardware teams lose time at the handoffs between tools: Which BOM matches
which Gerber zip? Which firmware did this unit get? What changed between R2
and R3? Hardware Studio owns those handoffs. It imports real files from
KiCad, Fusion 360, PlatformIO, and supplier spreadsheets, freezes them into
an immutable hash-sealed revision, tracks builds, units, firmware, and test
evidence, and tells you honestly what is missing before a factory pack is
complete. Hoping does not compute — every claim is derived from files and
records, or it is labelled incomplete.

![Hardware Studio landing page](docs/screenshots/landing.png)

Studio routes are path-based and shareable (`/studio/import`,
`/studio/builder`, `/studio/bridge`, `/studio/build-test-pack`).

Import a KiCad BOM, get it parsed and checked, then freeze a hash-sealed
revision — captured from the real app:

![Frozen revision in Import & Freeze](docs/screenshots/studio-frozen.png)

Builder Mode composes verified ESP32-C3 blocks into a netlist that is
re-parsed and ERC-checked live:

![Builder Mode](docs/screenshots/studio-builder.png)

## Features that exist today

- **Import real hardware files** — KiCad BOM/CPL CSV with unit conversion,
  KiCad S-expression netlists, `.kicad_pcb` boards, DXF, STEP metadata, STL,
  plus JLCPCB / LCSC / supplier BOM spreadsheets with exact-MPN matching.
  Files are classified fail-closed; BOM↔CPL cross-checked; unknown units
  are never guessed.
- **Freeze immutable revisions** — one revision binds items, BOM lines, and
  SHA-256-sealed files with a deterministic content hash. Revisions diff
  exactly. Changes (ECOs) never mutate frozen revisions.
- **Builds, units, firmware** — builds pin frozen revisions and record
  once-only file bytes; units get serials and firmware stamps.
- **Test evidence without fake passes** — procedure steps, recorded runs,
  and verdicts re-derived from steps. Missing evidence is Incomplete,
  never Pass.
- **Factory pack & readiness** — deterministic pack evaluation
  (Gerber/Drill, BOM, CPL, STEP, test procedure, evidence) and an
  all-domain checklist over firmware, cadence, supplier coverage,
  placement match, Gerber pack, board–enclosure fit, ERC, and tests.
- **Checks** — Gerber pack completeness, electrical-rule checks over
  netlists, and board–enclosure fit with clearance blockers.
- **Viewers fed only by your files** — Gerber layers rendered from parsed
  primitives, KiCad board outlines/footprints/tracks, GLB 3D models, and
  real STEP geometry via OpenCascade (WASM). No fallback geometry.
- **Create Mode (build it here)** — start from a working template, pick
  verified ESP32-C3 blocks, wire signals by clicking pins on a visual
  canvas, and generate a KiCad netlist + BOM, an unrouted `.kicad_pcb`
  placement draft (parse-back verified), a laser-ready enclosure DXF,
  a live board↔enclosure fit check, and a PlatformIO firmware skeleton.
  Every change is a typed, audited, undoable operation; invalid wiring
  is refused before a netlist exists.
- **MCP design tools with human approval** — AI/MCP clients can read the
  design and propose operations, but cannot approve their own proposals.
  You approve in the studio inbox; approval is consumed once on apply.
- **Local bridge** — authenticated loopback bridge for PlatformIO
  build/flash/monitor with explicit approval tokens and per-unit firmware
  stamping.
- **Durable local record** — localStorage-backed store, lossless
  serialize/parse, backup export/import, corrupt data fails loudly.

## The loop

```text
Import files (any domain)
        ↓
Freeze an immutable revision (hash-sealed)
        ↓
Build → units → firmware stamps
        ↓
Test procedures → recorded evidence
        ↓
Factory pack completeness + all-domain readiness
        ↓
Order externally with the exact frozen files
```

## Two doors, one record

- **Bring your files** — KiCad, Fusion 360, FreeCAD, PlatformIO, supplier
  sheets. Files are the API between your tools and your record.
- **Builder Mode** — verified blocks compose into real KiCad netlists,
  BOMs, and enclosure DXFs that enter the same frozen revisions.

## Run locally

Requirements: Node.js 20+, npm. Optional: PlatformIO CLI for firmware
through the bridge.

```bash
git clone https://github.com/Ankit6149/hardware-studio.git
cd hardware-studio
npm install
npm run dev
```

Open `http://localhost:3000/studio`.

## Local bridge (optional)

The bridge runs PlatformIO on your machine from the browser workspace,
behind loopback auth and one-time approval tokens.

```bash
node packages/local-bridge/bridgeServer.js
```

See `docs/bridge_contract_example.json` for the HTTP contract and
`src/components/studio/BridgeWorkbench.tsx` for the UI.

## Verify

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

## Architecture

- `src/record/` — the spine: products, items, frozen revisions, changes,
  builds, units, test runs. Pure, fail-closed, hash-sealed.
- `src/import/` — format adapters: BOM/CPL, netlist, KiCad board, DXF,
  STEP, STL, supplier BOMs. Files are parsed structurally; nothing is
  invented.
- `src/checks/` — Gerber pack, ERC, board–enclosure fit.
- `src/release/` — factory pack evaluation and all-domain readiness.
- `src/builder/` — verified blocks, composition, enclosure DXF.
- `src/viewer3d/` / `src/viewer2d/` — OpenCascade STEP, GLB, Gerber,
  and board viewers fed only by parsed data.
- `src/bridge/` + `packages/local-bridge/` — local PlatformIO bridge.
- `src/components/studio/` — Import & Freeze, Build/Test/Pack, Bridge,
  and Builder workbenches.

Read [PRODUCT.md](PRODUCT.md) for users, entry points, states, and
provenance, and the
[diagnosis](docs/research/HARDWARE_STUDIO_PRODUCT_DIAGNOSIS_AND_RESTRUCTURE.md)
for why the platform is structured around handoffs, not clones.

## Principles

- **Truthful state** — status is derived from files and evidence.
- **Fail closed** — missing input is a named blocker, not a guess.
- **No invented data** — part numbers, stock, prices, units, and verdicts
  are never fabricated or defaulted into existence.
- **Local first** — the record lives on your machine; machine operations
  go through an authenticated loopback bridge.

## Status & roadmap

See [docs/CURRENT_STATUS.md](docs/CURRENT_STATUS.md) and
[docs/ROADMAP.md](docs/ROADMAP.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and feature requests
welcome — especially real-world files that break a parser (exporter,
version, and a reduced failing fixture if possible).

## Safety

Outputs require independent electrical and mechanical review, CAM
inspection, and physical prototype testing before manufacturing. See
[docs/SAFETY_AND_LIMITATIONS.md](docs/SAFETY_AND_LIMITATIONS.md).

## License

[MIT](LICENSE)

