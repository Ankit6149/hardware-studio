import type { ImportIssue } from './types';

/** Length units this metadata scan can prove from the file text. */
export type StepLengthUnit = 'mm' | 'm' | 'in' | 'unknown';

export interface StepLengthUnitInfo {
  unit: StepLengthUnit;
  /** Multiply a file-unit length by this to get millimetres; null when unknown. */
  toMm: number | null;
}

/**
 * Bounds over the CARTESIAN_POINT coordinates found in the file.
 *
 * These are control-point bounds, not the exact B-Rep bounding box:
 * curved geometry can bulge beyond its control points, and some
 * geometry has no CARTESIAN_POINT at its true extremes. Treat the
 * values as an approximation for triage, never as exact extents.
 */
export interface StepPointBounds {
  pointCount: number;
  /** Minimum corner in file units, or null when no valid points were found. */
  min: [number, number, number] | null;
  max: [number, number, number] | null;
  size: [number, number, number] | null;
  /** Same corners converted to millimetres; null when the unit is unknown. */
  minMm: [number, number, number] | null;
  maxMm: [number, number, number] | null;
  sizeMm: [number, number, number] | null;
}

export interface StepEntityCounts {
  closedShell: number;
  advancedFace: number;
  manifoldSolidBrep: number;
}

export interface StepMetadataResult {
  ok: boolean;
  errors: ImportIssue[];
  /** First FILE_SCHEMA string (e.g. an AP214/AP242 identifier), or null. */
  schema: string | null;
  productNames: string[];
  lengthUnit: StepLengthUnitInfo;
  /** Control-point bounds, not exact B-Rep bbox. See {@link StepPointBounds}. */
  pointBounds: StepPointBounds;
  entityCounts: StepEntityCounts;
}

const OPENING_MARKER = 'ISO-10303-21';
const CLOSING_MARKER = 'END-ISO-10303-21;';
const MAX_GATHER_LINES = 5;
const MAX_GATHER_CHARS = 4000;
const NUMBER_TOKEN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/;

interface UnitCandidate {
  id: number | null;
  unit: Exclude<StepLengthUnit, 'unknown'>;
  toMm: number;
  conversion: boolean;
}

function err(code: string, message: string): ImportIssue {
  return { code, message, severity: 'error' };
}

function emptyResult(errors: ImportIssue[]): StepMetadataResult {
  return {
    ok: false,
    errors,
    schema: null,
    productNames: [],
    lengthUnit: { unit: 'unknown', toMm: null },
    pointBounds: {
      pointCount: 0,
      min: null,
      max: null,
      size: null,
      minMm: null,
      maxMm: null,
      sizeMm: null,
    },
    entityCounts: { closedShell: 0, advancedFace: 0, manifoldSolidBrep: 0 },
  };
}

/** True when an opening `ISO-10303-21` marker exists (the `END-` one does not count). */
function hasOpeningMarker(text: string): boolean {
  let from = 0;
  for (;;) {
    const idx = text.indexOf(OPENING_MARKER, from);
    if (idx < 0) return false;
    if (text.slice(Math.max(0, idx - 4), idx) !== 'END-') return true;
    from = idx + 1;
  }
}

/** Offsets of every occurrence of `needle` in `line` (linear scan). */
function occurrencesOf(line: string, needle: string): number[] {
  const offsets: number[] = [];
  let from = 0;
  for (;;) {
    const idx = line.indexOf(needle, from);
    if (idx < 0) return offsets;
    offsets.push(idx);
    from = idx + needle.length;
  }
}

/**
 * Join the current line with following lines until the statement
 * terminator `;` appears, so entities wrapped across lines still
 * parse. Bounded in both lines and characters.
 */
function gatherStatement(lines: readonly string[], start: number): string {
  let text = lines[start];
  let next = start;
  while (
    !text.includes(';') &&
    next + 1 < lines.length &&
    next - start < MAX_GATHER_LINES - 1 &&
    text.length < MAX_GATHER_CHARS
  ) {
    next += 1;
    text += `\n${lines[next]}`;
  }
  return text.slice(0, MAX_GATHER_CHARS);
}

/** Read a STEP single-quoted string starting at `start` (the opening quote). */
function readQuotedString(
  src: string,
  start: number,
): { value: string; end: number } | null {
  let value = '';
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === "'") {
      if (src[i + 1] === "'") {
        value += "'";
        i += 2;
        continue;
      }
      return { value, end: i + 1 };
    }
    value += src[i];
    i += 1;
  }
  return null;
}

/** Collect up to `limit` quoted strings at/after `from`, stopping at `;`. */
function quotedStringsAfter(src: string, from: number, limit: number): string[] {
  const values: string[] = [];
  const end = Math.min(src.length, from + 2000);
  let i = from;
  while (i < end && values.length < limit) {
    if (src[i] === ';') break;
    if (src[i] === "'") {
      const quoted = readQuotedString(src, i);
      if (quoted === null) break;
      values.push(quoted.value);
      i = quoted.end;
      continue;
    }
    i += 1;
  }
  return values;
}

/** Entity id from a leading `#123 =` on the line, or null. */
function entityIdOf(line: string): number | null {
  const match = /^\s*#(\d+)\s*=/.exec(line.slice(0, 40));
  return match ? Number(match[1]) : null;
}

/**
 * Parse `SI_UNIT(.MILLI.,.METRE.)` / `SI_UNIT($,.METRE.)` at `idx`.
 * Only metre-based units with a provable mapping are returned:
 * MILLI -> mm, no prefix -> m. Other prefixes/names yield null
 * (reported as unknown by the caller) rather than a guessed mapping.
 */
function parseSiUnit(src: string, idx: number, id: number | null): UnitCandidate | null {
  const match =
    /^SI_UNIT\(\s*(?:(?:\.([A-Za-z]+)\.|\$)\s*,\s*)?\.([A-Za-z]+)\.\s*\)/.exec(
      src.slice(idx, idx + 96),
    );
  if (!match) return null;
  if (match[2].toUpperCase() !== 'METRE') return null;
  const prefix = match[1]?.toUpperCase() ?? null;
  if (prefix === 'MILLI') return { id, unit: 'mm', toMm: 1, conversion: false };
  if (prefix === null) return { id, unit: 'm', toMm: 1000, conversion: false };
  return null;
}

/**
 * Parse `CONVERSION_BASED_UNIT('INCH',...)` at `idx`. The inch is
 * exactly 25.4 mm; a `LENGTH_MEASURE(<factor>)` in the same statement,
 * when present, overrides with the file's own stated factor.
 */
function parseConversionUnit(
  src: string,
  idx: number,
  id: number | null,
): UnitCandidate | null {
  const names = quotedStringsAfter(src, idx, 1);
  if (names.length === 0 || names[0].toUpperCase() !== 'INCH') return null;
  let toMm = 25.4;
  const statementEnd = src.indexOf(';', idx);
  const segment = src.slice(idx, statementEnd < 0 ? idx + 500 : statementEnd);
  const measure = /LENGTH_MEASURE\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?)\s*\)/.exec(
    segment,
  );
  if (measure) {
    const factor = Number(measure[1]);
    if (Number.isFinite(factor) && factor > 0) toMm = factor;
  }
  return { id, unit: 'in', toMm, conversion: true };
}

/** Unit entity ids from `GLOBAL_UNIT_ASSIGNED_CONTEXT((#a,#b,...),...)` at `idx`. */
function parseAssignedUnitIds(src: string, idx: number): number[] | null {
  const argsOpen = src.indexOf('(', idx);
  if (argsOpen < 0) return null;
  const listOpen = src[argsOpen + 1] === '(' ? argsOpen + 1 : argsOpen;
  const listClose = src.indexOf(')', listOpen);
  if (listClose < 0) return null;
  const ids: number[] = [];
  const pattern = /#(\d+)/g;
  const segment = src.slice(listOpen, listClose);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(segment)) !== null) {
    ids.push(Number(match[1]));
  }
  return ids.length > 0 ? ids : null;
}

/** Parse the `(x,y,z)` triple of `CARTESIAN_POINT('name',(x,y,z))` at `idx`. */
function parseCartesianTriple(src: string, idx: number): [number, number, number] | null {
  let i = src.indexOf('(', idx);
  if (i < 0) return null;
  i += 1;
  while (i < src.length && ' \t\r\n'.includes(src[i])) i += 1;
  if (src[i] === "'") {
    const quoted = readQuotedString(src, i);
    if (quoted === null) return null;
    i = quoted.end;
  } else {
    while (i < src.length && src[i] !== ',' && src[i] !== ';') i += 1;
  }
  while (i < src.length && ' \t\r\n'.includes(src[i])) i += 1;
  if (src[i] !== ',') return null;
  i += 1;
  while (i < src.length && ' \t\r\n'.includes(src[i])) i += 1;
  if (src[i] !== '(') return null;
  const close = src.indexOf(')', i);
  if (close < 0) return null;
  const parts = src.slice(i + 1, close).split(',');
  if (parts.length !== 3) return null;
  const nums: number[] = [];
  for (const part of parts) {
    const token = part.trim();
    if (!NUMBER_TOKEN.test(token)) return null;
    const value = Number(token);
    if (!Number.isFinite(value)) return null;
    nums.push(value);
  }
  return [nums[0], nums[1], nums[2]];
}

function pickCandidate(candidates: readonly UnitCandidate[]): StepLengthUnitInfo | null {
  if (candidates.length === 0) return null;
  const distinct = new Set(candidates.map((c) => c.unit));
  if (distinct.size === 1) {
    return { unit: candidates[0].unit, toMm: candidates[0].toMm };
  }
  // An inch file also defines its millimetre SI basis unit; the
  // conversion-based unit is the model unit in that pattern. Any
  // other conflict stays unresolved instead of guessed.
  const inch = candidates.find((c) => c.conversion);
  return inch ? { unit: inch.unit, toMm: inch.toMm } : null;
}

/**
 * Resolve the model length unit without guessing. The
 * GLOBAL_UNIT_ASSIGNED_CONTEXT assignment wins when present;
 * otherwise all unit definitions must agree (modulo the inch-basis
 * pattern above). Absent or ambiguous evidence yields `unknown`.
 */
function resolveLengthUnit(
  candidates: readonly UnitCandidate[],
  assignedIds: readonly number[] | null,
): StepLengthUnitInfo {
  if (assignedIds !== null && assignedIds.length > 0) {
    const assigned = candidates.filter(
      (c) => c.id !== null && assignedIds.includes(c.id),
    );
    const picked = pickCandidate(assigned);
    if (picked !== null) return picked;
    if (assigned.length > 0) return { unit: 'unknown', toMm: null };
  }
  return pickCandidate(candidates) ?? { unit: 'unknown', toMm: null };
}

function scaled(
  triple: [number, number, number],
  factor: number,
): [number, number, number] {
  return [triple[0] * factor, triple[1] * factor, triple[2] * factor];
}

/**
 * Extract header/unit/geometry metadata from STEP (ISO 10303-21) text.
 *
 * Fail-closed: text without an opening `ISO-10303-21` marker, or
 * without the `END-ISO-10303-21;` terminator (truncated file),
 * returns `ok: false` with structured errors and empty metadata —
 * partial metadata is never presented as usable. A missing length
 * unit is reported as `unknown` with a null conversion factor, never
 * guessed. This is a single linear line scan with only small bounded
 * per-entity patterns, so large files cannot trigger catastrophic
 * regex backtracking. It is a metadata scan, not a B-Rep parser:
 * `pointBounds` covers CARTESIAN_POINT control points only.
 */
export function parseStepMetadata(text: string): StepMetadataResult {
  if (typeof text !== 'string' || text.trim() === '') {
    return emptyResult([
      err('empty-input', 'STEP input is empty; nothing to parse.'),
    ]);
  }

  const structural: ImportIssue[] = [];
  if (!hasOpeningMarker(text)) {
    structural.push(
      err(
        'missing-step-header',
        'Input has no ISO-10303-21 header marker; it is not a STEP Part 21 file.',
      ),
    );
  }
  if (!text.includes(CLOSING_MARKER)) {
    structural.push(
      err(
        'truncated-step-file',
        'Input has no END-ISO-10303-21; terminator; the STEP file appears truncated.',
      ),
    );
  }
  if (structural.length > 0) return emptyResult(structural);

  const lines = text.split(/\r\n|\r|\n/);
  if (lines[0]?.startsWith('\uFEFF')) lines[0] = lines[0].slice(1);

  let schema: string | null = null;
  const productNames: string[] = [];
  const candidates: UnitCandidate[] = [];
  let assignedUnitIds: number[] | null = null;
  const entityCounts: StepEntityCounts = {
    closedShell: 0,
    advancedFace: 0,
    manifoldSolidBrep: 0,
  };
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let pointCount = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    entityCounts.closedShell += occurrencesOf(line, 'CLOSED_SHELL(').length;
    entityCounts.advancedFace += occurrencesOf(line, 'ADVANCED_FACE(').length;
    entityCounts.manifoldSolidBrep += occurrencesOf(line, 'MANIFOLD_SOLID_BREP(').length;

    let gathered: string | null = null;
    const statement = (): string => {
      if (gathered === null) gathered = gatherStatement(lines, lineIdx);
      return gathered;
    };
    const id = entityIdOf(line);

    if (schema === null && line.includes('FILE_SCHEMA(')) {
      const values = quotedStringsAfter(statement(), line.indexOf('FILE_SCHEMA('), 1);
      if (values.length > 0 && values[0] !== '') schema = values[0];
    }

    for (const offset of occurrencesOf(line, 'PRODUCT(')) {
      const strings = quotedStringsAfter(statement(), offset, 2);
      // PRODUCT(id, name, ...): the name is the second string; fall
      // back to the id when the name is absent or empty.
      const name =
        strings.length >= 2 && strings[1] !== '' ? strings[1] : strings[0];
      if (name) productNames.push(name);
    }

    for (const offset of occurrencesOf(line, 'SI_UNIT(')) {
      const candidate = parseSiUnit(statement(), offset, id);
      if (candidate !== null) candidates.push(candidate);
    }
    for (const offset of occurrencesOf(line, 'CONVERSION_BASED_UNIT(')) {
      const candidate = parseConversionUnit(statement(), offset, id);
      if (candidate !== null) candidates.push(candidate);
    }

    if (assignedUnitIds === null && line.includes('GLOBAL_UNIT_ASSIGNED_CONTEXT(')) {
      assignedUnitIds = parseAssignedUnitIds(
        statement(),
        line.indexOf('GLOBAL_UNIT_ASSIGNED_CONTEXT('),
      );
    }

    for (const offset of occurrencesOf(line, 'CARTESIAN_POINT(')) {
      const triple = parseCartesianTriple(statement(), offset);
      if (triple === null) continue;
      pointCount += 1;
      for (let axis = 0; axis < 3; axis += 1) {
        if (triple[axis] < min[axis]) min[axis] = triple[axis];
        if (triple[axis] > max[axis]) max[axis] = triple[axis];
      }
    }
  }

  const lengthUnit = resolveLengthUnit(candidates, assignedUnitIds);
  const size: [number, number, number] | null =
    pointCount > 0
      ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
      : null;
  const toMm = lengthUnit.toMm;
  const pointBounds: StepPointBounds = {
    pointCount,
    min: pointCount > 0 ? [...min] : null,
    max: pointCount > 0 ? [...max] : null,
    size,
    minMm: pointCount > 0 && toMm !== null ? scaled(min, toMm) : null,
    maxMm: pointCount > 0 && toMm !== null ? scaled(max, toMm) : null,
    sizeMm: size !== null && toMm !== null ? scaled(size, toMm) : null,
  };

  return {
    ok: true,
    errors: [],
    schema,
    productNames,
    lengthUnit,
    pointBounds,
    entityCounts,
  };
}



