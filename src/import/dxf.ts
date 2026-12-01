import type { ImportIssue } from './types';

/** Drawing units proved from the DXF header `$INSUNITS` variable. */
export interface DxfUnits {
  /** Raw `$INSUNITS` value (group code 70), or null when absent/malformed. */
  insunits: number | null;
  /**
   * Multiply a file-unit length by this to get millimetres.
   * 1 (inches) -> 25.4, 4 (millimetres) -> 1. Unitless (0), absent,
   * malformed, or any other code -> null. Never guessed.
   */
  toMm: number | null;
}

export interface DxfLine {
  type: 'LINE';
  layer: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  start: [number, number];
  end: [number, number];
}

export interface DxfCircle {
  type: 'CIRCLE';
  layer: string;
  x: number;
  y: number;
  center: [number, number];
  radius: number;
}

export interface DxfArc {
  type: 'ARC';
  layer: string;
  x: number;
  y: number;
  center: [number, number];
  radius: number;
  /** Degrees, group code 50. */
  startAngle: number;
  /** Degrees, group code 51. */
  endAngle: number;
}

export interface DxfLwPolyline {
  type: 'LWPOLYLINE';
  layer: string;
  points: [number, number][];
  vertices: [number, number][];
  /** True when group code 70 has bit 1 set. */
  closed: boolean;
}

export type DxfEntity = DxfLine | DxfCircle | DxfArc | DxfLwPolyline;

export interface DxfBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  min: [number, number];
  max: [number, number];
  /** Extents in file units. */
  size: [number, number];
  minMm: [number, number] | null;
  maxMm: [number, number] | null;
  /** Extents in millimetres; null when the file unit is unknown. */
  sizeMm: [number, number] | null;
}

export interface DxfResult {
  ok: boolean;
  errors: ImportIssue[];
  units: DxfUnits;
  entities: DxfEntity[];
  /** Bounds in file units over all valid entities, or null when none. */
  bounds: DxfBounds | null;
  /** Mirror of `bounds.sizeMm`; null when bounds or units are unknown. */
  sizeMm: [number, number] | null;
}

interface Pair {
  code: number;
  value: string;
  /** 1-based line number of the group-code line. */
  line: number;
}

function err(code: string, message: string, row?: number): ImportIssue {
  return row === undefined
    ? { code, message, severity: 'error' }
    : { code, message, severity: 'error', row };
}

function emptyResult(errors: ImportIssue[], units: DxfUnits = { insunits: null, toMm: null }): DxfResult {
  return { ok: false, errors, units, entities: [], bounds: null, sizeMm: null };
}

/** Strict numeric parse: empty or non-finite text yields null, never 0. */
function num(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Strict integer parse for group codes / flags / `$INSUNITS`. */
function int(raw: string | undefined): number | null {
  const value = num(raw);
  return value !== null && Number.isInteger(value) ? value : null;
}

/** First value for `code` in an entity's pairs, or undefined. */
function firstValue(pairs: readonly Pair[], code: number): string | undefined {
  return pairs.find((p) => p.code === code)?.value;
}

function layerOf(pairs: readonly Pair[]): string {
  const raw = firstValue(pairs, 8);
  // DXF default layer when group code 8 is absent is "0".
  return raw === undefined || raw.trim() === '' ? '0' : raw.trim();
}

/** Read `$INSUNITS`: a code-9 `$INSUNITS` pair followed by code 70. */
function readUnits(pairs: readonly Pair[]): DxfUnits {
  for (let i = 0; i < pairs.length; i += 1) {
    if (pairs[i].code === 9 && pairs[i].value.trim() === '$INSUNITS') {
      const next = pairs[i + 1];
      if (next === undefined || next.code !== 70) return { insunits: null, toMm: null };
      const insunits = int(next.value);
      if (insunits === null) return { insunits: null, toMm: null };
      if (insunits === 1) return { insunits, toMm: 25.4 };
      if (insunits === 4) return { insunits, toMm: 1 };
      // 0 = unitless; every other code is unproven here. Never guess mm.
      return { insunits, toMm: null };
    }
  }
  return { insunits: null, toMm: null };
}

interface BoundsAcc {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  any: boolean;
}

function extend(acc: BoundsAcc, x: number, y: number): void {
  if (x < acc.minX) acc.minX = x;
  if (y < acc.minY) acc.minY = y;
  if (x > acc.maxX) acc.maxX = x;
  if (y > acc.maxY) acc.maxY = y;
  acc.any = true;
}

function extendEntity(acc: BoundsAcc, entity: DxfEntity): void {
  if (entity.type === 'LINE') {
    extend(acc, entity.x1, entity.y1);
    extend(acc, entity.x2, entity.y2);
    return;
  }
  if (entity.type === 'CIRCLE') {
    extend(acc, entity.x - entity.radius, entity.y - entity.radius);
    extend(acc, entity.x + entity.radius, entity.y + entity.radius);
    return;
  }
  if (entity.type === 'ARC') {
    const { x, y, radius, startAngle, endAngle } = entity;
    const pointAt = (deg: number): [number, number] => {
      const norm = ((deg % 360) + 360) % 360;
      if (norm === 0) return [x + radius, y];
      if (norm === 90) return [x, y + radius];
      if (norm === 180) return [x - radius, y];
      if (norm === 270) return [x, y - radius];
      const rad = (deg * Math.PI) / 180;
      return [x + radius * Math.cos(rad), y + radius * Math.sin(rad)];
    };
    const [sx, sy] = pointAt(startAngle);
    const [ex, ey] = pointAt(endAngle);
    extend(acc, sx, sy);
    extend(acc, ex, ey);
    // DXF arcs run counter-clockwise from start to end angle; include
    // any cardinal extreme swept along the way.
    let sweep = ((endAngle - startAngle) % 360 + 360) % 360;
    if (sweep === 0 && endAngle !== startAngle) sweep = 360;
    for (const cardinal of [0, 90, 180, 270]) {
      const along = ((cardinal - startAngle) % 360 + 360) % 360;
      if (along <= sweep) {
        const [cx, cy] = pointAt(cardinal);
        extend(acc, cx, cy);
      }
    }
    return;
  }
  // LWPOLYLINE: vertex bounds. Bulge (code 42) arcs are not expanded.
  for (const [px, py] of entity.points) extend(acc, px, py);
}

function buildBounds(entities: readonly DxfEntity[], toMm: number | null): DxfBounds | null {
  const acc: BoundsAcc = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, any: false };
  for (const entity of entities) extendEntity(acc, entity);
  if (!acc.any) return null;
  const size: [number, number] = [acc.maxX - acc.minX, acc.maxY - acc.minY];
  const scaled = (pair: [number, number]): [number, number] | null =>
    toMm === null ? null : [pair[0] * toMm, pair[1] * toMm];
  return {
    minX: acc.minX,
    minY: acc.minY,
    maxX: acc.maxX,
    maxY: acc.maxY,
    min: [acc.minX, acc.minY],
    max: [acc.maxX, acc.maxY],
    size,
    minMm: scaled([acc.minX, acc.minY]),
    maxMm: scaled([acc.maxX, acc.maxY]),
    sizeMm: scaled(size),
  };
}

/** Build one entity from its pairs, or record an error and return null. */
function buildEntity(
  type: string,
  pairs: readonly Pair[],
  startLine: number,
  errors: ImportIssue[],
): DxfEntity | null {
  const layer = layerOf(pairs);
  const bad = (message: string): null => {
    errors.push(err('invalid-entity', message, startLine));
    return null;
  };

  if (type === 'LINE') {
    const x1 = num(firstValue(pairs, 10));
    const y1 = num(firstValue(pairs, 20));
    const x2 = num(firstValue(pairs, 11));
    const y2 = num(firstValue(pairs, 21));
    if (x1 === null || y1 === null || x2 === null || y2 === null) {
      return bad('LINE is missing a finite coordinate (group codes 10, 20, 11, 21 are required).');
    }
    return { type: 'LINE', layer, x1, y1, x2, y2, start: [x1, y1], end: [x2, y2] };
  }

  if (type === 'CIRCLE' || type === 'ARC') {
    const x = num(firstValue(pairs, 10));
    const y = num(firstValue(pairs, 20));
    const radius = num(firstValue(pairs, 40));
    if (x === null || y === null || radius === null || radius < 0) {
      return bad(`${type} is missing a finite centre/radius (group codes 10, 20, 40 are required).`);
    }
    if (type === 'CIRCLE') {
      return { type: 'CIRCLE', layer, x, y, center: [x, y], radius };
    }
    const startAngle = num(firstValue(pairs, 50));
    const endAngle = num(firstValue(pairs, 51));
    if (startAngle === null || endAngle === null) {
      return bad('ARC is missing a finite start/end angle (group codes 50, 51 are required).');
    }
    return { type: 'ARC', layer, x, y, center: [x, y], radius, startAngle, endAngle };
  }

  // LWPOLYLINE: repeated 10/20 vertex pairs in order; 70 bit 1 = closed.
  const points: [number, number][] = [];
  let pendingX: number | null = null;
  let malformed = false;
  for (const pair of pairs) {
    if (pair.code === 10) {
      if (pendingX !== null) malformed = true;
      pendingX = num(pair.value);
      if (pendingX === null) malformed = true;
    } else if (pair.code === 20) {
      const y = num(pair.value);
      if (pendingX === null || y === null) {
        malformed = true;
      } else {
        points.push([pendingX, y]);
      }
      pendingX = null;
    }
  }
  if (pendingX !== null) malformed = true;
  if (malformed) {
    return bad('LWPOLYLINE has a missing or non-finite vertex coordinate (group codes 10, 20).');
  }
  if (points.length === 0) {
    return bad('LWPOLYLINE has no vertices (group codes 10, 20 are required).');
  }
  const flag = int(firstValue(pairs, 70)) ?? 0;
  const closed = (flag & 1) === 1;
  return { type: 'LWPOLYLINE', layer, points, vertices: points, closed };
}

const ENTITY_TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE']);

/**
 * Parse ASCII DXF group-code pairs.
 *
 * Extracts LINE, CIRCLE, ARC and LWPOLYLINE entities from the ENTITIES
 * section (layer from group code 8) and the `$INSUNITS` header unit.
 * Bounds are computed in file units; `sizeMm` is only present when the
 * header proves the unit (1 = inches, 4 = millimetres) — unitless or
 * unknown units yield a null `toMm`, never a guessed millimetre factor.
 *
 * Fail-closed: empty input, binary DXF, an odd number of group lines,
 * a non-integer group code, a missing ENTITIES section, or any missing
 * / non-finite required coordinate returns `ok: false` with structured
 * errors. Valid entities already parsed are still reported alongside
 * the errors for inspection. LWPOLYLINE bulges (code 42) are not
 * expanded, so polyline bounds are vertex bounds.
 */
export function parseDxf(text: string): DxfResult {
  if (typeof text !== 'string' || text.trim() === '') {
    return emptyResult([err('empty-input', 'DXF input is empty; nothing to parse.')]);
  }
  if (text.startsWith('AutoCAD Binary DXF')) {
    return emptyResult([err('binary-dxf-unsupported', 'Binary DXF is not supported; ASCII DXF is required.')]);
  }

  const lines = text.split(/\r\n|\r|\n/);
  if (lines[0]?.startsWith('\uFEFF')) lines[0] = lines[0].slice(1);
  // A trailing newline produces a final empty element, not a group line.
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const errors: ImportIssue[] = [];
  if (lines.length % 2 !== 0) {
    errors.push(
      err('odd-group-lines', `DXF has an odd number of group lines (${lines.length}); group-code/value pairs are incomplete.`),
    );
    // Drop the dangling last line so pair parsing below stays aligned,
    // but the result remains a failure.
    lines.pop();
  }

  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = int(lines[i]);
    if (code === null) {
      return emptyResult([
        ...errors,
        err('invalid-group-code', `DXF group code on line ${i + 1} is not an integer: ${lines[i].trim()}`, i + 1),
      ]);
    }
    pairs.push({ code, value: lines[i + 1], line: i + 1 });
  }

  const units = readUnits(pairs);
  const entities: DxfEntity[] = [];
  let section: string | null = null;
  let sawEntities = false;

  let i = 0;
  while (i < pairs.length) {
    const pair = pairs[i];
    if (pair.code !== 0) {
      i += 1;
      continue;
    }
    const marker = pair.value.trim();

    if (marker === 'EOF') break;
    if (marker === 'SECTION') {
      const namePair = pairs[i + 1];
      section = namePair !== undefined && namePair.code === 2 ? namePair.value.trim() : null;
      if (section === 'ENTITIES') sawEntities = true;
      i += 2;
      continue;
    }
    if (marker === 'ENDSEC') {
      section = null;
      i += 1;
      continue;
    }
    if (section !== 'ENTITIES' || !ENTITY_TYPES.has(marker)) {
      i += 1;
      continue;
    }

    // Collect this entity's pairs until the next code-0 pair.
    const startLine = pair.line;
    const body: Pair[] = [];
    let j = i + 1;
    while (j < pairs.length && pairs[j].code !== 0) {
      body.push(pairs[j]);
      j += 1;
    }
    const entity = buildEntity(marker, body, startLine, errors);
    if (entity !== null) entities.push(entity);
    i = j;
  }

  if (!sawEntities) {
    errors.push(err('missing-entities-section', 'DXF has no ENTITIES section; nothing to extract.'));
    return emptyResult(errors, units);
  }

  const bounds = buildBounds(entities, units.toMm);
  return {
    ok: errors.length === 0,
    errors,
    units,
    entities,
    bounds,
    sizeMm: bounds?.sizeMm ?? null,
  };
}
