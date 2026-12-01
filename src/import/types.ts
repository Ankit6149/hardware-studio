/**
 * Output shapes for pure-text KiCad importers.
 *
 * These shapes are deliberately small and mappable onto a future record
 * spine (`items` / `bomLines` / `files` / `blockers`). This module does not
 * import `src/record` — mapping into record types is the caller's job.
 *
 * Precision rule: unsupported or malformed input is reported through
 * structured `errors`/`blockers` (each at least `{ code, message }`).
 * Parsers never invent rows, never guess missing columns, and never
 * substitute placeholder values for data that was not in the file.
 */

/** A structured problem found while importing. `row` is 1-based source line. */
export interface ImportIssue {
  code: string;
  message: string;
  row?: number;
  field?: string;
  refdes?: string;
  severity: 'error' | 'blocker';
}

/** One parsed BOM line. `refdes` is the expanded reference-designator list. */
export interface BomLine {
  refdes: string[];
  value: string | null;
  footprint: string | null;
  mpn: string | null;
  manufacturer: string | null;
  datasheet: string | null;
  description: string | null;
  quantity: number;
  /** 1-based line number in the source text (header is line 1). */
  row: number;
  /** The reference cell exactly as it appeared (before expansion). */
  rawReference: string;
}

/** One placed item: a BOM line expanded to a single refdes. */
export interface BomItem {
  refdes: string;
  value: string | null;
  footprint: string | null;
  mpn: string | null;
  manufacturer: string | null;
  datasheet: string | null;
  description: string | null;
  row: number;
}

export interface BomImportResult {
  bomLines: BomLine[];
  /** Expanded per-refdes view of `bomLines`, for record-spine mapping. */
  items: BomItem[];
  /** Parse-level failures (missing columns, malformed rows, bad numbers). */
  errors: ImportIssue[];
  /** Semantic problems in otherwise parsed data (e.g. qty mismatch). */
  blockers: ImportIssue[];
  ok: boolean;
}

/** One parsed CPL (component placement / position) line. */
export interface CplLine {
  designator: string;
  midX: number;
  midY: number;
  /** Normalized to `top`/`bottom` when recognized, else the lowercased raw value. */
  layer: string;
  rotation: number;
  value: string | null;
  footprint: string | null;
  row: number;
}

export interface CplImportResult {
  cplLines: CplLine[];
  /** Same lines, exposed under the spine-friendly name. */
  items: CplLine[];
  errors: ImportIssue[];
  blockers: ImportIssue[];
  ok: boolean;
}

export interface CrossCheckResult {
  blockers: ImportIssue[];
  ok: boolean;
  matchedRefdes: string[];
  bomOnlyRefdes: string[];
  cplOnlyRefdes: string[];
}

export type FileKind = 'gerber' | 'drill' | 'step' | 'glb' | 'other';

/** Spine-friendly file record produced by `classifyFiles`. */
export interface ClassifiedFile {
  name: string;
  kind: FileKind;
  /** Lowercased extension including the dot, or '' when the name has none. */
  extension: string;
}
