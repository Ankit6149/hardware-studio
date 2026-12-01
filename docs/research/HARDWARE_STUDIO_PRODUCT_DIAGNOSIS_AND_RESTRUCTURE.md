# Hardware Studio â€” Product Diagnosis and Restructure Plan

**Date:** 2026-11-29
**Repo audited:** `Desktop/hardware studio` at `6590490` (master)
**Scope:** Full repo read â€” code, docs, research, git history, tests. Tests and typecheck re-run locally for this audit.
**Status:** Diagnosis only. No code was changed by this audit.

---

## 1. The one-line verdict

**You built shallow clones of seven mature tools instead of the one missing layer between them.**

The code is not "bad" in the broken sense â€” `npm run typecheck` passes and
`npm test` passes **184/184 tests (46 files)** at HEAD. The product bet is wrong:

- Real hardware teams will not redraw a board in a worse KiCad, model an
  enclosure in a worse Fusion, or write firmware in a worse PlatformIO.
- What they *do* suffer from is the space **between** those tools: which
  revision is truth, which BOM matches which Gerbers, what changed since the
  last spin, which physical units passed which test on which firmware, and
  what exactly was sent to the factory.
- Hardware Studio tried to own the tools. It should own the **handoffs,
  revisions, and evidence** â€” and import everything else.

Your later research already figured this out on paper
(`HARDWARE_STUDIO_MASTER_PRODUCT_RESEARCH_AND_BUILD_BLUEPRINT.md` Â§2.3,
native-vs-adapter rule). The code was built before / against that rule.
That gap â€” research says "orchestrate", code says "replace" â€” is the whole story.

---

## 2. What you actually built (evidence)

| Fact | Evidence |
|---|---|
| 47,594 lines in `src/`, 200 `.ts/.tsx` files | Counted at HEAD |
| 359 commits in ~40 days (2026-07-02 â†’ 2026-08-11) | `git log --all` |
| One god store: `src/store/projectStore.ts`, 3,343 lines / 140 KB | Graphify god node #1: `useProjectStore`, 69 edges |
| One god type: `Project` with ~50 optional arrays, legacy + new models coexisting | `src/types/index.ts:632` â€” `nodes/edges/bom/testing/pinMap` live next to `requirements/architectureNodes/mechanicalObjects/validationTests` |
| 32 sidebar items, 8 domains, 25 surfaces â€” but several items are the same screen with a different tab | `src/lib/navigationRegistry.ts`; `AppShell.tsx:40` â€” ProductStudio serves 5 items, FirmwareStudio 4, Validation 3, Revisions 3 |
| 5 separate Zustand stores, incl. a parallel product-design model + repository | `src/store/*`, `src/lib/product-design/{model,types,repository}.ts` |
| Two product-graph implementations | `src/core/productGraph/graph.ts` vs `src/lib/product/productGraph.ts` |
| 12 blueprint-related files | `BlueprintCanvas/Dossier/Sheets` + `blueprints/*` + 4 exporters |
| Persistence = whole project JSON in browser `localStorage` | `projectStore.ts:344,416,459` |
| **No import parser for any real engineering file** (KiCad, STEP, Gerber) | Search: only own-JSON `FileReader` in `ProjectManager.tsx:114` |
| Manufacturing output = hand-concatenated Gerber strings | `src/lib/nativeExports.ts:291` (`generateNativeGerberCopperTop`) |
| 171 TODO/placeholder/fallback/guessed/provisional markers in `src/` | Ripgrep count at HEAD |
| Graph is stale | `.graphify/GRAPH_REPORT.md` built from `ceaef7e`; HEAD is `6590490` after bulk branch merges |

Self-knowledge already in the repo (and correct):

- `docs/CURRENT_STATUS.md` â€” honest: every domain is "Foundation" or "Partial", none production-ready.
- `PRODUCT_STATUS.md:36` â€” historical "V1 complete / V5 release candidate" claims invalidated.
- `docs/architecture/STUDIO_UNIFICATION_AUDIT.md:7` â€” "mounts many separate workbench components through one shell, but that is not the same as a unified engineering product."
- `docs/development/PRODUCT_RECOVERY_EXECUTION_PLAN.md:38` â€” "This should be treated as a controlled rebuild around retained useful code, not as a sequence of cosmetic fixes."

So the repo *knows*. It just never stopped adding surfaces long enough to act on it.

---

## 3. Why this happened â€” root causes

### 3.1 The research catalogued tools, not jobs

`HARDWARE_STUDIO_DOMAIN_TOOL_LANDSCAPE.md` maps 14 domains Ã— benchmark tools
(DOORS, Teamcenter, Allegro, Ansys, TestStandâ€¦). That is a **feature taxonomy**.
It answers "what exists?" â€” never:

- Who is the *one* first user? (The master blueprint lists **11 roles** at once, Â§3.1â€“3.11.)
- What did their last board spin actually look like, hour by hour?
- Where did they lose a week or scrap boards? What did that cost?
- What would they stop doing in Excel/Drive/WhatsApp if this existed?

Feature-taxonomy research always produces a sidebar that mirrors the taxonomy.
That is literally your navigation: Product / Mechanical / Electronics / PCB /
Firmware / Validation / Outputs = a shelf of tool categories, not a workflow.

**Missing research (the kind that would have changed the build):**

1. 5â€“8 interviews with people who shipped â‰¥1 physical product in the last year.
2. One end-to-end teardown: follow a single real product (e.g. your Ring
   template, but *real*) from PRD â†’ KiCad â†’ JLCPCB order â†’ bring-up â†’ Rev B.
3. Workflow teardowns of Duro / OpenBOM / Arena / Flux â€” not their feature
   lists, their *first 10 minutes* and their *revision moment*.

The landscape doc even schedules this as "Pass B â€” Workflow teardowns" (Â§6).
Pass B never gated the build. Code started from Pass A.

### 3.2 Organised by discipline nouns, not lifecycle verbs

Real hardware work is not "open the Mechanical tool, then the PCB tool."
It is a sequence of **physical builds with gates**:

```text
Proof of concept â†’ EVT â†’ DVT â†’ PVT â†’ Mass production
     (can it work?)  (does the   (does it survive   (can the factory
                      design       real use +        build it at rate
                      work?)       compliance?)      and yield?)
```

Each gate has exit criteria: functions pass on the bench + BOM stable (EVT);
reliability/drop/EMC on production-intent parts (DVT); line yield and test
coverage at rate (PVT). Units are physical, counted, serialized. A "test"
only means something tied to *a specific unit, built to a specific revision,
running a specific firmware hash*.

Hardware Studio has EVT/DVT/PVT as dropdown labels, but no Build object, no
units/serials, no gate. `workflowProfiles.ts` offers domain toggles
("Electronics + PCB", "Firmware + Device") â€” tool bundles, not stages.
So the app feels unstructured because the *real* structure of hardware work
(build â†’ learn â†’ change â†’ respin) is absent; only the tool shelf remains.

### 3.3 The fatal flaw: a closed data model

A team adopting Hardware Studio today must **re-enter** their product by hand
into your JSON (or start from your templates: Arduino Uno, BLE button, Ring).
There is no KiCad import, no STEP import, no BOM CSV import with supplier
normalisation, no Git repo link for firmware. Meanwhile the export side
*invents* Gerbers instead of checking the real ones.

Data-entry tax > value on day one, forever. Every successful product in this
space (Duro, OpenBOM, Altium 365, even Flux) starts by **ingesting** the
files teams already have. Interop is not a Phase-12 feature; it is the product.

### 3.4 Breadth-first AI building, no reference product

359 commits / 40 days, branch-per-domain (`feature/visual-representation-system`,
`feature/product-design-editor`, `feature/adaptive-workflows`â€¦), bulk-merged
at the end (see the `merge: incorporate â€¦ into master` chain at HEAD).
Each branch added a workbench; none was forced to carry **one real product
to a real factory order**. Tests grew with helpers (184 green!) while no
browser end-to-end journey exists â€” your own `QA_CHECKLIST.md` lists this
under "Missing verification layers."

Green tests + no shipped board = the exact failure mode. The tests prove
helpers agree with themselves. Only a fab house, a bench, and a respin
prove a hardware tool.

### 3.5 Truthfulness debt

Fallback/guessed geometry, manually-checkable "Verified" factory files, and
readiness scores made draft output *look* authoritative. In hardware,
confident-and-wrong is worse than nothing: it costs scrap, tooling, and weeks.
The docs have since been made admirably honest. The UI/engines still generate
factory-looking artifacts from unqualified data. Pick one posture and enforce
it in code: **missing data = blocker, never a guessed default.**

### 3.6 "One graph" implemented as one big mutable object

The vision (one product graph, typed links, stale propagation) is right.
The implementation is one optional-field JSON blob in `localStorage`,
snapshotted whole for revisions, with a second in-memory project inside the
MCP server. That cannot support: two people, one factory reviewer, a diff
between Rev A and Rev B, or "show me everything this capacitor touches"
without scanning arrays. The concept needs *versioned records + typed
relations*; it got *a bigger spreadsheet cell*.

### 3.7 Side-verified proofs (main thread, independent of agents)

These were re-checked directly while the agent teardown ran:

1. **The bridge is real but unwired.** `packages/local-bridge/bridgeServer.js`
   is genuinely decent â€” loopback `127.0.0.1:9`, mandatory session token
   (`:91`), `spawn(..., {shell:false})` (`:48`), real `pio` calls (`:122,134,158`).
   But **zero browser code calls it**: searching `src/` for bridge fetches
   finds only tests (`bridgeSecurity.test.ts`) and marketing copy. A tested
   engine the product never uses â€” the repo's core pattern in miniature.
2. **MCP lives in a parallel universe.** `mcpServer.ts:12` defaults to a
   hard-coded `proj_mcp_default` / `board_main` project. Meanwhile the Gerber
   exporter falls back to `'board-main'` (`nativeExports.ts`, activeBoardId
   fallback). Three board-ID conventions (`board_main`, `board-main`,
   template IDs) = silent wrong-board exports.
3. **The Gerber exporter invents geometry.** Fixed apertures for everything
   (8 mil traces, 50 mil round pads regardless of design), and when no traces
   exist it *falls back to drawing diagonal lines* from editor-layout nets
   with an invented `+40` offset. A fab file must never contain a fallback
   drawing. Missing data must be an error, not artwork.
4. **Readiness is a score, not a gate.** `readinessScore.ts:64` starts every
   domain at 100 and subtracts penalties (`-=30`, `-=50`â€¦). Percentages invite
   "87% ready â€” ship it." Hardware needs binary blockers: *unrouted net â†’
   cannot release. Full stop.*
5. **A new user starts in the legacy world.** `emptyTemplate.ts:11` sets
   `activeView:"master"` (the legacy blueprint canvas) with only legacy
   arrays â€” no board, no requirement, no first action. First-run = empty
   legacy canvas + 32-item sidebar. That is the "unstructured" feeling,
   experienced in the first 30 seconds.
6. **The landing page is honest** (`page.tsx:177` "Not ready for production").
   Trust problem is the *product generating factory-looking files*, not the copy.

---

## 4. How hardware teams actually work

Forget tool categories. Hardware work is: **design in specialist tools â†’
freeze a revision â†’ build physical units â†’ test physical units â†’ change â†’
respin.** Software can be patched after shipping; a PCB cannot. That one
fact creates the entire workflow â€” revisions, BOM control, and evidence.

### 4.1 The universal loop (every team size)

```text
PRD / requirements â”€â”€â–º architecture & part choices
        â”‚                      â”‚
        â–¼                      â–¼
  ECAD (schematic+PCB)   MCAD (enclosure)   Firmware (repo)
        â”‚  STEP of board â”€â”€â–º fit check â—„â”€â”€ enclosure STEP
        â–¼
  FREEZE Rev A: Gerbers + drill + BOM + CPL + STEP + firmware tag (one pack, checksummed)
        â–¼
  Order (JLCPCB/PCBWay/CM) â”€â”€â–º wait daysâ€“weeks â”€â”€â–º units arrive (serialised by hand)
        â–¼
  Bring-up & test per unit â”€â”€â–º bug list â”€â”€â–º ECO / Rev B â”€â”€â–º repeat
        â–¼
  EVT (design works?) â†’ DVT (survives + compliance?) â†’ PVT (factory yield?) â†’ MP
```

Key properties your data model must respect:

- **Files are the API.** Gerber/Excellon, STEP, BOM CSV, CPL, firmware binary
  + git tag. Tools exchange files at revision boundaries, not live objects.
- **Time is physical.** Lead times (parts, fab, tooling) dominate the
  schedule; "what did we order, when does it land, what's the substitute?"
  is daily work.
- **The unit is real.** Tests happen to *serial #007 built to Rev B with
  firmware `a3f9c1`*. A test result without unit+rev+firmware is astrology.
- **Change is the dangerous moment.** Most scrap comes from mismatch:
  BOM Rev B + Gerber Rev A, or a substituted part nobody re-validated.

### 4.2 Stack by team size (what they will NOT give up)

| | Solo / indie | Startup (3â€“10) | Scale-up / regulated |
|---|---|---|---|
| ECAD | KiCad | KiCad or Altium | Altium / Allegro / Xpedition |
| MCAD | Fusion / FreeCAD | Fusion / Onshape / SolidWorks | SolidWorks / Creo / NX |
| Firmware | PlatformIO / ESP-IDF + Git | GitHub + CI builds | + HIL test rigs |
| BOM/PLM | Spreadsheet (painful) | Duro / OpenBOM / Arena | Arena / Windchill / Teamcenter |
| Fab | JLCPCB / PCBWay upload | CM with DFM review loop | NPI builds, MES, as-built records |
| Glue today | Drive folders `RevB_FINAL_v2/` | Notion + Sheets + Slack | ECO workflow in PLM |

Read the last row carefully: **the glue is the product opportunity.**
Nobody's pain is "my schematic editor is missing." Their pain is
`RevB_FINAL_v2_REALLYFINAL.zip` sent to the factory with the wrong BOM inside.

### 4.3 The pains, ranked by cost when they bite

1. **Revision mismatch** (BOMâ†”Gerberâ†”firmware) â†’ scrap build, weeks lost.
2. **Component stock/lifecycle surprise** at order time â†’ redesign under panic.
3. **ECADâ†”MCAD fit** (board grew 0.4 mm, enclosure didn't) â†’ respin.
4. **Change impact unknown** ("we swapped the IMU â€” what tests are now lies?")
5. **Test evidence scattered** (bench notes, photos, chat) â†’ DVT/compliance chaos.
6. **Factory questions** answered from someone's inbox memory.

Sources: [EVT/DVT/PVT explained (AvaLabs)](https://www.avalabs.tech/learn/evt-dvt-pvt);
[Prototype to Production (HardwareMap)](https://www.hardwaremap.com/blog/prototype-to-production);
[BOM software: Sheets to PLM (HardwareMap)](https://www.hardwaremap.com/blog/bill-of-materials-software);
[Why PLM outperforms spreadsheets (Arena)](https://www.arenasolutions.com/blog/where-used-in-boms-arena-excel/);
[Altium multi-CAD / ECAD-MCAD](https://resources.altium.com/p/multi-cad-environment-advantages-best-practices).
(Agent H is verifying/expanding this mapping against the codebase.)

### 4.4 Completeness sweep â€” things outside every subsystem scope

Main-thread sweep of the *full* file inventory (so nothing is overlooked):

- **Master is lint-red.** `npm run lint` fails at HEAD: **6 errors, 61 warnings**
  (merge fallout: `prefer-const`, setState-in-effect, `any`, unescaped entities).
  Typecheck âœ“, tests âœ“ (184), build âœ“ â€” but the CI gate (`ci.yml` runs lint)
  would fail on master today. "Green" was never the full picture.
- **107 KB of dead code ships in the tree.** All six
  `src/components/blueprints/sheets/*.tsx` (93.5 KB) + `BlueprintPageLayout`
  are imported by nothing â€” the live path is `BlueprintSheetRenderer`.
  Plus `exportBoardPlan.ts`, `componentSearch.ts`, `ui/EmptyState.tsx`,
  `board/boardTypes.ts`. Dead code that *looks* like the blueprint system is
  a trap for every future contributor/agent.
- **7 overlapping exporters** in `src/lib/export*.ts` (Sheets 23.6 KB, Dossier
  21.5 KB, Markdown, Firmware, BoardPlan, Csv, Json) + `nativeExports` +
  `blueprintPackExport` â€” no single "release package" concept, just formats.
- **Design system bypassed:** `src/ui/` has 7 primitives, used ~11 times,
  vs **318 raw `<button>`** elements. Every workbench styles itself â†’ the
  visual inconsistency `STUDIO_UNIFICATION_AUDIT` complains about.
- **Two routes total** (`/`, `/studio` â€” build output). No deep link to a
  project/board/component/test. You cannot send a factory reviewer a URL to
  the thing they're reviewing. For a collaboration/handoff product that's fatal.
- **Repo hygiene:** `.github/ux-batch-payload/part-00..15` (126 KB, tracked)
  + trigger txt files + a self-rewriting "apply-ux-batch" workflow are still
  in git; `public/` still carries default Next.js SVGs; `src/__tests__/runTests.js`
  is a second, pre-Vitest test runner. Leftovers from AI-batch delivery
  mechanics became permanent residents.
- **Native dialogs survive** in production paths: `BoardCanvas.tsx:412`
  `alert('Board design saved!')`, `PropertiesPanel.tsx:56` `window.confirm` â€”
  despite tests asserting their absence in *other* files. Guard tests check
  the files already fixed, not the product.

---

## 5. Pain-by-pain: does Hardware Studio help, ignore, or hurt?

| Real pain | Today in Hardware Studio | Verdict |
|---|---|---|
| Revision mismatch BOMâ†”Gerberâ†”FW | Revisions = whole-project JSON snapshots; Gerbers regenerated from live editable state (with fallbacks) | **Hurts** â€” creates a new mismatch source |
| Part stock/lifecycle at order time | Hard-coded library, no supplier/stock data | Ignores |
| ECADâ†”MCAD fit | Own rectangle/Three.js-box world, no STEP in/out of real tools | Ignores (parallel toy geometry) |
| Change impact | Graph exists as arrays + 2 engines; stale flags partial | Half-helps (best idea, unfinished) |
| Test evidence per unit/rev/FW | Tests not bound to serials/builds/FW hash in live UI | Ignores the binding that makes evidence meaningful |
| Factory handoff pack | 7+ exporters, draft Gerbers with invented geometry | **Hurts** â€” dangerous confidence |
| "Where do I start / what's next?" | 32-item sidebar, legacy empty canvas first | Hurts â€” overwhelm is the onboarding |

The pattern: **every fix is aimed at the design-authoring moment (already
served by great tools) and misses the freeze/build/change moments (served by
folders and spreadsheets).** Aim at the second set.

---

## 6. The fix â€” one wedge, structured around builds

### 6.1 Positioning (say this sentence, build only this)

> **Hardware Studio is the revision & build record for KiCad-era hardware
> teams: import your design outputs, freeze a build, track every unit and
> test against it, and send the factory one pack that cannot mismatch.**

One user: a solo founder / 2â€“5 person team shipping a KiCad + Fusion product
through JLCPCB/PCBWay or a small CM. They keep KiCad, Fusion, PlatformIO.
You own: **Item/BOM truth, Revision freeze, Build/Unit record, Change log,
Test evidence, Release pack.** Editors become *viewers/checkers* of imported
files, not authoring tools, until the wedge proves out.

### 6.2 The structured way of working (objects, not workbenches)

```text
Product
 â””â”€ Item (part/assembly, MPN, lifecycle) â”€â”€ BOM line (qty, refdes, DNP, alternates)
 â””â”€ DesignFile (KiCad/Gerber/STEP/FW binary â€” external, SHA-256, source tool+version)
 â””â”€ Revision (IMMUTABLE freeze: BOM rev + file hashes + FW git tag + notes)  â† the atom
 â””â”€ Change (ECO-lite: what, why, affected items/tests, Rev Aâ†’B diff)
 â””â”€ Build (a purchase: factory, qty, order files = exactly one Revision)
 â”‚    â””â”€ Unit (serial, as-built deviations, FW flashed)
 â”‚         â””â”€ TestRun (procedure rev, measurements+units+tolerance, evidence files, verdict, reviewer)
 â””â”€ Gate (EVT/DVT/PVT checklist bound to Revisions/Builds â€” binary blockers, no % scores)
```

Rules that fix the diagnosed flaws:

1. **Import-first, zero re-entry.** KiCad BOM/Gerber zip, STEP, CSV BOM,
   firmware binary+tag in <10 min. No import = no product.
2. **Missing data = blocker.** Delete every geometric/value fallback in
   check/export paths. Unplaced part blocks the pack; it never gets invented
   coordinates.
3. **Revisions immutable + diffable.** Freeze hashes content; Rev B shows a
   human diff (BOM lines, files, FW). Snapshots-in-the-same-JSON die.
4. **Evidence binds to Unit+Revision+FW.** No free-floating pass/fail.
5. **One pack out.** A single ReleasePack exporter (zip + manifest + checksums
   + README for the factory) replaces 7 exporters. If it isn't in the frozen
   Revision, it isn't in the pack.
6. **Deep links.** `/p/:product/r/:rev`, `/build/:id/unit/:serial` â€” a URL
   is the handoff.
7. MCP/AI later, on top of *this* record (read/draft over revisions), not
   over canvas JSON. The bridge (already real) gets wired to record Builds
   and flashed firmware per Unit â€” its first real job.

### 6.3 Keep / Freeze / Kill (preliminary â€” agents refining per-subsystem)

| Keep & build on | Freeze (no new work, don't delete yet) | Kill / archive |
|---|---|---|
| `local-bridge` (real, secure-ish) â€” wire it | Schematic/PCB/mechanical *editors* â†’ demote to viewers | Dead sheets (107 KB), `runTests.js`, ux-batch payload |
| Revision/release concepts â†’ rebuild as content-addressed freezes | Blueprint generators â†’ single ReleasePack drawing later | Duplicate product-graph (pick one), duplicate product-design model |
| Validation test/run types â†’ rebind to Unit/Rev/FW | 3D previews â†’ imported STEP viewer later | Native Gerber *generation* (replace with Gerber *checking*) |
| Honest status docs + safety posture | MCP server â†’ re-point at revision record | Readiness % scores â†’ binary gates; templates as onboarding |
| Navigation registry idea â†’ lifecycle rail (Defineâ†’Freezeâ†’Buildâ†’Testâ†’Change) | Templates â†’ demo data only | Legacy `nodes/edges/editorLayouts` model (migrate or drop) |

### 6.4 Alternatives considered (pick ONE consciously)

| Wedge | User | Why not first |
|---|---|---|
| **A. Build/Release record (recommended)** | KiCad indie/startup | â€” attacks pains #1,4,5,6; import-first; no engine moonshots |
| B. EVT test-evidence tracker only | Teams at DVT | Valuable but needs Aâ€™s Revision/Unit spine anyway â†’ becomes Aâ€™s module |
| C. Component/BOM intelligence (stock, alternates) | EE at order time | Needs supplier data deals (Octopart etc.); strong Phase 2 on Aâ€™s Item model |
| D. Keep all-in-one editors, "finish" them | Everyone/nobody | 7 engines Ã— years each (KiCad=30 yrs). This is the current path. It is why we're here |

---

## 7. Sort-out sequence (stop â†’ learn â†’ rebuild narrow)

**Days 0â€“30 â€” Stop the bleeding (no new features).**
Freeze workbench PRs. Tag `archive/all-in-one-2026` at HEAD; delete dead
107 KB + payload junk on a cleanup branch; make lint green; mark every
editor "viewer/experimental" in UI; disable native Gerber generation behind
a loud "unqualified draft" interstitial (or remove). Write the wedge PRD
(one page: user, job, import list, pack contents, non-goals).

**Days 15â€“45 â€” Research redo (Pass B, for real this time).**
Interview 8 builders who shipped in the last 12 months (script: last spin
timeline, worst mismatch story, show me your Rev folder + BOM sheet, what
did the factory ask?). Teardown Duro/OpenBOM/Flux *first-10-minutes + revision
moment*. Dogfood target: take ONE real board of yours through a real
JLCPCB order using only the proposed flow on paper. Success = 8 interview
notes + 1 paper-trail respin, zero code.

**Days 30â€“90 â€” Build the wedge spine.**
New versioned-record data layer (SQLite/IndexedDB locally; same schema the
MCP/bridge processes share â€” kill the dual-project split). Importers:
KiCad BOM+Gerber zip (parse + hash + basic checks: BOMâ†”placement refdes
match), BOM CSV, STEP (store+hash+view), FW binary+tag. Objects per Â§6.2.
Freeze/diff/build/unit/test/pack flows. Lifecycle-rail nav (5 stages, not
31 items). E2E browser test: importâ†’freezeâ†’buildâ†’unitâ†’testâ†’packâ†’verify
checksums. Ship to your 8 interviewees; measure: time-to-first-frozen-rev,
pack sent to a real fab.

**After 90 â€” only what wedge users pull:** supplier/stock on Items (wedge C),
ECAD-MCAD fit check (board STEP vs enclosure STEP bounding/clearance),
change-impact over the typed graph, MCP read/draft over revisions.

**Repo surgery:** don't refactor `projectStore.ts` in place â€” extract.
Keep this repo as the archive + design lab; build the wedge in a fresh
`src/` module boundary (or new repo) importing only: bridge, types worth
saving (validation), UI primitives (enforced this time). Refactoring the
monolith "properly" before choosing the wedge is the next trap.

---

## 8. Appendix â€” agent teardown findings (merged 2026-11-29)

All 8 teardown agents + synthesis completed (294 tool calls total across
agents). Their structured evidence payloads exceeded inline limits and are
retained in session storage; per-scope verdicts below are their returned
findings, with the strongest claims independently re-verified on the main
thread (marked âœ“). The PCB agent returned no headline note; its seam is
covered by the synthesis verdict + main-thread Gerber inspection (Â§3.7.3).

### 8.1 Per-subsystem verdicts

**A. Shell / navigation / product** â€” 32 visible nav items, 25 surfaces,
8 domains, 6 workflow profiles, 6 templates (direct-read counts). Click-count
and remount context losses traced in code (`AppShell renderSurface`, store
defaults). *Correction to Â§2: visible nav items = 32, not 31* (multi-line
`blueprint-editor` item; re-counted âœ“).

**B. Electronics / schematic / BOM** â€” *Upgrade + downgrade vs Â§Â§1â€“7:*
single `BoardComponent` identity **is genuinely built** (keep it). But
definitionâ†’instance is a lossy snapshot (`required` dropped, default nets
phantom-filled); ERC is name-substring heuristics over pad assignments,
**never over wires**; library = 25 hardcoded definitions with **8 missing
footprints silently faked**; BOM / Power / PinMap are three separate string
tables generated from architecture-block *names* â€” **not derived from
schematic instances**. Routed via `UnifiedWorkbenchAdapters` wrappers;
power/pin-map still route to legacy tables.

**C. PCB / routing / exports** â€” (synthesis + Â§3.7.3) Identity exists at
`BoardComponent` but **breaks at every downstream seam**; factory pack is
*viewer-openable, not fabrication-safe* (fixed apertures, fallback diagonal
artwork, `board-main` fallback vs `board_main` elsewhere). Keep pad-aware
routing *concepts* as a checker; kill native Gerber generation.

**D. Mechanical / 3D / blueprints** â€” KEEP `MechanicalCanvas` as honest 2D
zoning, `representationRegistry`, `UnifiedBoard3DView` as *labelled preview*,
`BlueprintSheets`+generator as the sole blueprint path. KILL
`BlueprintDossier`, `blueprints/sheets/*` (6 files â€” matches main-thread
dead-code sweep âœ“), one duplicate blueprint serializer, STL exporter as-is.
FIX equal-height no-op, polygon/rotation/dimension dead ends, false
"Isometric Preview (SVG)" tab, DXF geometry/exposure, collision gating on
guessed dimensions.

**E. Firmware / bridge / MCP** â€” Four disconnected islands: bridge
unreachable from browser (âœ“ Â§3.7.1), **best codegen + simulator unreachable
from UI**, MCP serves its own empty in-memory project (âœ“ Â§3.7.2).
25/25 scoped tests pass **but mock exactly the boundaries that are broken**.

**F. Validation / revisions / readiness** â€” Direct answers, all worse than
Â§Â§1â€“7 assumed: test runs have **no serial/board-rev/FW-hash fields at all**;
live UI **never executes the runner** (tests only); evidence = plain-text
value/URL, no files/hashes/review; **manual auto-pass exists via two paths**
(runner substring rule; checkbox + empty evidence in `calculateTestStatus`);
revisions = deep JSON snapshots, random IDs, no hash; branch storage
mismatch makes UI branches **unswitchable**, merge covers 2 entity types;
readiness mostly counts/presence/string-matching (unrouted nets and
validation failures don't move the score); **`approveRelease` never checks
validation** â€” verified âœ“: it only checks status and fabricates
`manufacturingPackageId: mfg_pkg_${rc.id}`. **No hard release block exists.**

**G. Data / store / tests / history** â€” `Project` = 4 model generations in
one 55-field type; hand-listed serializers **drop fields including
`isFrozen` and `schemaVersion`** (verified âœ“ â€” absent from
`projectSerialization.ts`, present in `types/index.ts:640,648`, so *released
projects unfreeze on reload*); snapshot undo covers **~46 of 176 mutation
paths** and leaks across project loads; 184/184 tests pass, **0 browser/DOM**;
**CI is self-blocking on HEAD** â€” `ci.yml` exits 1 if
`.github/ux-batch-payload` exists, and it is tracked (verified âœ“, 16 parts),
so master CI fails *before* the lint errors in Â§4.4; `.graphify` graph is
**232 commits stale** despite `stale:false`.

**H. Research vs real world** â€” Confirms Â§3.1/Â§4: research catalogued tools,
code rebuilt weaker native copies instead of the adapters its own Â§2.3
mandates; real KiCad/Fusion/PLM users pay a re-entry tax; templates (fiction
or empty) substitute for import/onboarding. 3 team-size workflows + pain map
align with Â§4.2â€“4.3.

**Synthesis (agent 9)** â€” Golden-path verdict: *identity exists at
`BoardComponent` but breaks at every downstream seam; factory pack is
viewer-openable, not fabrication-safe.* One strong asset to preserve:
honest disclaimers (`representationRegistry`, `CURRENT_STATUS`,
`nativeExports`) â€” the rebuild should keep that honesty as **fail-closed
behaviour**, not just copy.

### 8.2 Corrections applied to Â§Â§1â€“7 from agent evidence

1. Â§2 nav count **31 â†’ 32** visible items.
2. "Copies everywhere" â†’ refined: **one component identity exists**; it
   *degrades* at each seam (lossy snapshot â†’ heuristic ERC â†’ name-based BOM
   tables â†’ fixed-aperture Gerber). Fix seams, don't reinvent identity.
3. Release gating is **absent**, not "partial": `approveRelease` checks
   nothing engineering. Any wedge build starts with a real gate.
4. CI status is **red for two independent reasons** (self-blocking hygiene
   guard + 6 lint errors), not one.
5. Persistence is **lossy**, not just local: freeze/schema fields drop on
   round-trip. Current "revisions" cannot be trusted as records.

### 8.3 Final merged verdict

Main-thread diagnosis and 9-agent teardown converge: **stop building
editors, own the freeze/build/evidence record, import everything else,
fail closed.** Keep: `BoardComponent` identity, bridge, validation types,
representation-trust labelling, honest docs. Everything else is freeze,
demote-to-viewer, or delete per Â§6.3 + Â§8.1D. First engineering acts in
order: (1) unblock CI (delete payload, green lint), (2) kill dead 107 KB,
(3) remove/fabrication-gate native Gerber generation + manual auto-pass,
(4) lossless versioned-record spine (Revision/Build/Unit/TestRun),
(5) KiCad import. Nothing else until a real board goes through it.

**Audit method note:** Â§Â§1â€“7 written side-by-side from direct inspection
(`typecheck` âœ“, `test` 184/184 âœ“, `build` âœ“, `lint` âœ— 6 errors/61 warnings,
re-run 2026-11-29); Â§8 merges completed agent findings with independent
re-verification of nav count, CI guard, serializer drops, and
`approveRelease`. Unresolved: agents' full structured payloads remain in
session storage (headlines merged here); no live-browser playthrough was
run by any agent â€” first-run claims are code-traced, and the 30-day plan's
first user test should confirm them.


