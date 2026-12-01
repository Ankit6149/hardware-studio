import { cellAt, findDuplicateHeaders, isBlankRow, mapHeaders, parseCsv } from './csv';
import type { CplImportResult, CplLine, ImportIssue } from './types';

const CPL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  designator: ['designator', 'designators', 'ref', 'refs', 'refdes', 'reference', 'references'],
  midX: ['midx', 'posx', 'x', 'xlocation', 'xcoordinate', 'centerx', 'midpointx'],
  midY: ['midy', 'posy', 'y', 'ylocation', 'ycoordinate', 'centery', 'midpointy'],
  layer: ['layer', 'side'],
  rotation: ['rotation', 'rot', 'orientation', 'angle'],
  value: ['value', 'val'],
  footprint: ['footprint', 'footprintname', 'package'],
};

const REQUIRED_FIELDS = ['designator', 'midX', 'midY', 'layer', 'rotation'] as const;

const TOP_LAYERS = new Set(['top', 'fcu', 'front', 't', '1']);
const BOTTOM_LAYERS = new Set(['bottom', 'bcu', 'back', 'b', '2']);

const STRICT_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Parse a length to millimetres. An explicit suffix is CONVERTED, never
 * stripped: `in` x25.4, `mil` x0.0254, `mm` (or bare) x1. Hex/binary and
 * any other shape are rejected as NaN.
 */
export function parseLengthMm(raw: string | null): number {
  if (raw === null) return Number.NaN;
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(mm|in|mil)?$/i.exec(raw.trim());
  if (!m) return Number.NaN;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return Number.NaN;
  const unit = (m[2] ?? 'mm').toLowerCase();
  return unit === 'in' ? value * 25.4 : unit === 'mil' ? value * 0.0254 : value;
}

/** Parse an angle in degrees (`deg`/`°` suffix allowed, value unchanged). */
export function parseAngleDeg(raw: string | null): number {
  if (raw === null) return Number.NaN;
  const cleaned = raw.trim().replace(/(deg|°)$/i, '').trim();
  return STRICT_NUMBER.test(cleaned) ? Number(cleaned) : Number.NaN;
}

/** Parse a length that may carry a unit suffix; result is millimetres. */
export function parseNumeric(raw: string | null): number {
  return parseLengthMm(raw);
}

/** Normalize a layer cell to `top`/`bottom` when recognized. */
export function normalizeLayer(raw: string): { layer: string; recognized: boolean } {
  const key = raw.toLowerCase().replace(/[\s_.\-]+/g, '');
  if (TOP_LAYERS.has(key)) return { layer: 'top', recognized: true };
  if (BOTTOM_LAYERS.has(key)) return { layer: 'bottom', recognized: true };
  return { layer: raw.trim().toLowerCase(), recognized: false };
}

function err(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'error' };
}

function blocker(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'blocker' };
}

/**
 * Parse a KiCad position (CPL / pick-and-place) CSV, e.g. header
 * `Designator,Val,Package,Mid X,Mid Y,Rotation,Layer` or the older
 * `Ref,Val,Package,PosX,PosY,Rot,Side` variant.
 *
 * Required columns: designator, mid X, mid Y, layer, rotation. Missing
 * required columns produce structured errors and zero rows. Non-numeric
 * coordinate/rotation cells produce a per-row error and the row is skipped
 * — values are never defaulted or guessed.
 */
export function parseCplCsv(text: string): CplImportResult {
  const errors: ImportIssue[] = [];
  const blockers: ImportIssue[] = [];
  const cplLines: CplLine[] = [];

  if (text.trim() === '') {
    errors.push(err({ code: 'empty-input', message: 'CPL input is empty; nothing to parse.' }));
    return { cplLines, items: [], errors, blockers, ok: false };
  }

  const { rows, issues } = parseCsv(text);
  for (const issue of issues) {
    errors.push(err({ code: issue.code, message: issue.message, row: issue.line }));
  }
  if (issues.length > 0 || rows.length === 0) {
    if (rows.length === 0 && issues.length === 0) {
      errors.push(err({ code: 'empty-input', message: 'CPL input contains no rows.' }));
    }
    return { cplLines, items: [], errors, blockers, ok: false };
  }

  const header = rows[0];
  for (const field of findDuplicateHeaders(header.cells, CPL_ALIASES)) {
    errors.push(
      err({
        code: 'duplicate-header',
        message: `CPL header maps column "${field}" more than once; refusing to guess which column wins.`,
        row: header.line,
        field,
      }),
    );
  }
  const cols = mapHeaders(header.cells, CPL_ALIASES);

  for (const field of REQUIRED_FIELDS) {
    if (cols[field] < 0) {
      errors.push(
        err({
          code: 'missing-required-column',
          message: `Required CPL column "${field}" not found in header [${header.cells.join(', ')}].`,
          row: header.line,
          field,
        }),
      );
    }
  }
  if (errors.length > 0) {
    return { cplLines, items: [], errors, blockers, ok: false };
  }

  const seen = new Map<string, number>();

  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (isBlankRow(row.cells)) continue;

    if (row.cells.length !== header.cells.length) {
      errors.push(
        err({
          code: 'malformed-row',
          message: `Row has ${row.cells.length} cells but header has ${header.cells.length}; row skipped.`,
          row: row.line,
        }),
      );
      continue;
    }

    const designator = cellAt(row.cells, cols.designator);
    if (designator !== null && /[,;\s]/.test(designator)) {
      errors.push(
        err({
          code: 'invalid-designator',
          message: `Designator "${designator}" names more than one placement; a CPL row must name exactly one. Row skipped.`,
          row: row.line,
          field: 'designator',
        }),
      );
      continue;
    }
    if (designator === null) {
      errors.push(
        err({
          code: 'empty-designator',
          message: 'Designator cell is empty; row skipped.',
          row: row.line,
          field: 'designator',
        }),
      );
      continue;
    }

    const rawX = cellAt(row.cells, cols.midX);
    const rawY = cellAt(row.cells, cols.midY);
    const rawRot = cellAt(row.cells, cols.rotation);
    const midX = parseLengthMm(rawX);
    const midY = parseLengthMm(rawY);
    const rotation = parseAngleDeg(rawRot);

    let rowOk = true;
    if (!Number.isFinite(midX)) {
      errors.push(
        err({
          code: 'invalid-number',
          message: `Mid X "${rawX ?? ''}" is not a number; row skipped.`,
          row: row.line,
          field: 'midX',
          refdes: designator,
        }),
      );
      rowOk = false;
    }
    if (!Number.isFinite(midY)) {
      errors.push(
        err({
          code: 'invalid-number',
          message: `Mid Y "${rawY ?? ''}" is not a number; row skipped.`,
          row: row.line,
          field: 'midY',
          refdes: designator,
        }),
      );
      rowOk = false;
    }
    if (!Number.isFinite(rotation)) {
      errors.push(
        err({
          code: 'invalid-number',
          message: `Rotation "${rawRot ?? ''}" is not a number; row skipped.`,
          row: row.line,
          field: 'rotation',
          refdes: designator,
        }),
      );
      rowOk = false;
    }
    if (!rowOk) continue;

    const rawLayerCell = cellAt(row.cells, cols.layer);
    if (rawLayerCell === null) {
      errors.push(
        err({
          code: 'empty-layer',
          message: 'Layer cell is empty; row skipped (layer is required).',
          row: row.line,
          field: 'layer',
          refdes: designator,
        }),
      );
      continue;
    }
    const rawLayer = rawLayerCell;
    const { layer, recognized } = normalizeLayer(rawLayer);
    if (!recognized) {
      blockers.push(
        blocker({
          code: 'unrecognized-layer',
          message: `Layer "${rawLayer}" is not a recognized top/bottom value; kept as "${layer}".`,
          row: row.line,
          field: 'layer',
          refdes: designator,
        }),
      );
    }

    cplLines.push({
      designator,
      midX,
      midY,
      layer,
      rotation,
      value: cellAt(row.cells, cols.value),
      footprint: cellAt(row.cells, cols.footprint),
      row: row.line,
    });

    const firstRow = seen.get(designator);
    if (firstRow !== undefined) {
      blockers.push(
        blocker({
          code: 'duplicate-designator-in-cpl',
          message: `Designator "${designator}" also appears on CPL line ${firstRow}.`,
          row: row.line,
          refdes: designator,
        }),
      );
    } else {
      seen.set(designator, row.line);
    }
  }

  if (cplLines.length === 0 && errors.length === 0) {
    blockers.push(blocker({ code: 'no-data-rows', message: 'CPL has a header but no data rows.' }));
  }

  return {
    cplLines,
    items: cplLines.map((line) => ({ ...line })),
    errors,
    blockers,
    ok: errors.length === 0 && blockers.length === 0,
  };
}
