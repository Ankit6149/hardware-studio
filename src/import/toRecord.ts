/**
 * Import -> record bridge.
 *
 * Maps the pure-text importer outputs (`src/import`) onto the versioned
 * record spine (`src/record`). This is the caller-side mapping that
 * `src/import/types.ts` deliberately leaves out of the importers.
 *
 * Precision rule (shared with both modules): data is never invented. A BOM
 * line without an MPN cannot become a record `BomLine` (record freeze
 * requires a non-empty `mpn`), so it is EXCLUDED from the mapped lines and
 * named in `blockers` instead of being carried across with a blank MPN. A
 * file whose `sha256` is not a real 64-char hex digest is likewise excluded
 * and named — `freezeRevision` pins file hashes, so a bad digest must never
 * reach a draft. A failed BOM import (`ok: false`) refuses draft creation
 * outright (`revision: null`): a draft is never built from untrusted rows.
 */
import { isSha256Hex } from '../record/canonical';
import type { BomLine as RecordBomLine, DesignFileKind, DesignFileRef, Revision } from '../record/types';
import { classifyFile, fileExtension } from './classify';
import type { BomImportResult } from './types';

// ---------------------------------------------------------------------------
// BOM lines
// ---------------------------------------------------------------------------

export interface BomToRecordLinesResult {
  lines: RecordBomLine[];
  /** Human-readable reasons imported lines were excluded. */
  blockers: string[];
}

function present(value: string | null): string | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Map imported BOM lines onto record `BomLine`s, one record line per
 * imported line. The record `refdes` field is the raw grouped string as it
 * appeared in the source (`rawReference`, e.g. `"R1,R2,R3"`) — not expanded
 * and not re-joined. `quantity`, `mpn`, `manufacturer` and `description`
 * carry across directly; the import `footprint` becomes the record
 * `package`, and `value` stays `value`. Optional fields are set only when
 * the import actually carried them.
 *
 * A line whose `mpn` is missing (null or blank) is excluded and named in
 * `blockers` by source row and raw reference, because record freeze
 * requires a non-empty MPN and a blank one must not be invented for it.
 */
export function bomToRecordLines(bom: BomImportResult): BomToRecordLinesResult {
  const lines: RecordBomLine[] = [];
  const blockers: string[] = [];

  for (const line of bom.bomLines) {
    const mpn = present(line.mpn);
    if (mpn === undefined) {
      blockers.push(
        `BOM line ${line.row} (${line.rawReference}): missing MPN; line excluded from record BOM (record freeze requires an MPN)`,
      );
      continue;
    }
    const mapped: RecordBomLine = {
      refdes: line.rawReference,
      mpn,
      quantity: line.quantity,
    };
    const manufacturer = present(line.manufacturer);
    if (manufacturer !== undefined) mapped.manufacturer = manufacturer;
    const description = present(line.description);
    if (description !== undefined) mapped.description = description;
    const pkg = present(line.footprint);
    if (pkg !== undefined) mapped.package = pkg;
    const value = present(line.value);
    if (value !== undefined) mapped.value = value;
    lines.push(mapped);
  }

  return { lines, blockers };
}

// ---------------------------------------------------------------------------
// Design files
// ---------------------------------------------------------------------------

/** A file to be pinned on a revision, identified by its SHA-256 digest. */
export interface ToRecordFileInput {
  id: string;
  name: string;
  sha256: string;
  sizeBytes: number;
  sourceTool?: string;
  sourceVersion?: string;
}

export interface FilesToDesignFileRefsResult {
  refs: DesignFileRef[];
  /** Human-readable reasons files were excluded. */
  blockers: string[];
}

function baseName(name: string): string {
  const normalized = name.replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

/** Stem is `bom` or ends in a separator + `bom` (e.g. `board-bom`, `rev2_bom`). */
function isBomCsvStem(stem: string): boolean {
  return stem === 'bom' || /[-_. ]bom$/.test(stem);
}

/** Stem carries a `pos`/`positions`/`cpl` token (e.g. `board-pos`, `board_cpl`). */
function isCplCsvStem(stem: string): boolean {
  return /(^|[-_. ])(pos|positions|cpl)([-_. ]|$)/.test(stem);
}

/**
 * Map a file name to a record `DesignFileKind`.
 *
 * - `.zip` -> `gerber-zip` (the record kind is for the packed gerber set;
 *   loose gerber/drill-layer files are not a zip and map to `other` rather
 *   than being mislabelled)
 * - classifyFile `drill` / `step` / `glb` -> `drill` / `step` / `glb`
 * - `.csv` whose stem ends in `bom` -> `bom-csv`
 * - `.csv` carrying a `pos`/`positions`/`cpl` token -> `cpl-csv`
 * - `.bin` / `.hex` -> `firmware-bin`
 * - everything else -> `other`
 */
export function designFileKindFor(name: string): DesignFileKind {
  const ext = fileExtension(name);
  if (ext === '.zip') return 'gerber-zip';
  if (ext === '.bin' || ext === '.hex') return 'firmware-bin';
  if (ext === '.csv') {
    const stem = baseName(name).slice(0, -ext.length).toLowerCase();
    if (isBomCsvStem(stem)) return 'bom-csv';
    if (isCplCsvStem(stem)) return 'cpl-csv';
    return 'other';
  }
  switch (classifyFile(name)) {
    case 'drill':
      return 'drill';
    case 'step':
      return 'step';
    case 'glb':
      return 'glb';
    default:
      return 'other';
  }
}

/**
 * Map imported files onto record `DesignFileRef`s. The kind is derived
 * from the file name (see `designFileKindFor`) and the digest is
 * normalized to lowercase. A file whose `sha256` fails `isSha256Hex` is
 * excluded and named in `blockers`: freeze pins file hashes, so an
 * unpinnable digest must never reach a draft.
 */
export function filesToDesignFileRefs(files: readonly ToRecordFileInput[]): FilesToDesignFileRefsResult {
  const refs: DesignFileRef[] = [];
  const blockers: string[] = [];

  for (const file of files) {
    if (!isSha256Hex(file.sha256)) {
      blockers.push(
        `file "${file.id}" (${file.name}): sha256 is not a 64-char hex digest; file excluded from revision`,
      );
      continue;
    }
    const ref: DesignFileRef = {
      id: file.id,
      name: file.name,
      kind: designFileKindFor(file.name),
      sha256: file.sha256.toLowerCase(),
      sizeBytes: file.sizeBytes,
    };
    if (file.sourceTool !== undefined) ref.sourceTool = file.sourceTool;
    if (file.sourceVersion !== undefined) ref.sourceVersion = file.sourceVersion;
    refs.push(ref);
  }

  return { refs, blockers };
}

// ---------------------------------------------------------------------------
// Draft revision
// ---------------------------------------------------------------------------

export interface BuildDraftRevisionInput {
  id: string;
  productId: string;
  name: string;
  bomResult: BomImportResult;
  files: readonly ToRecordFileInput[];
  firmwareTag?: string;
}

export interface BuildDraftRevisionResult {
  /** The draft (hash `''`, no `frozenAt`), or null when refused. */
  revision: Revision | null;
  /** Why the draft was refused, or what was excluded while building it. */
  blockers: string[];
}

/**
 * Build a draft record `Revision` from an imported BOM and a set of design
 * files. The draft's `bom` and `fileIds` come from `bomToRecordLines` and
 * `filesToDesignFileRefs`, so lines without an MPN and files with a bad
 * digest never enter it — they are reported in `blockers` instead, leaving
 * the draft freezeable via `freezeRevision` (pass the same files through
 * `filesToDesignFileRefs` to obtain the refs to pin).
 *
 * When `bomResult.ok` is false the draft is refused: `revision` is null
 * and `blockers` carries every upstream BOM error/blocker message.
 */
export function buildDraftRevision(input: BuildDraftRevisionInput): BuildDraftRevisionResult {
  const { bomResult } = input;
  if (!bomResult.ok) {
    const blockers = [...bomResult.errors, ...bomResult.blockers].map(
      (issue) => `bom [${issue.code}]: ${issue.message}`,
    );
    if (blockers.length === 0) {
      blockers.push('BOM import did not succeed (ok=false); draft revision refused');
    }
    return { revision: null, blockers };
  }

  const bom = bomToRecordLines(bomResult);
  const files = filesToDesignFileRefs(input.files);

  const revision: Revision = {
    id: input.id,
    productId: input.productId,
    name: input.name,
    fileIds: files.refs.map((ref) => ref.id),
    bom: bom.lines,
    hash: '',
  };
  if (input.firmwareTag !== undefined) revision.firmwareTag = input.firmwareTag;

  return { revision, blockers: [...bom.blockers, ...files.blockers] };
}
