import { cellAt, findDuplicateHeaders, isBlankRow, mapHeaders, parseCsv } from './csv';
import type { BomImportResult, BomItem, BomLine, ImportIssue } from './types';

const BOM_ALIASES: Readonly<Record<string, readonly string[]>> = {
  reference: ['reference', 'references', 'ref', 'refs', 'refdes', 'designator', 'designators'],
  value: ['value', 'val'],
  footprint: ['footprint', 'footprintname', 'package'],
  mpn: [
    'mpn',
    'manufacturerpart',
    'manufacturerpartnumber',
    'manufacturerpartno',
    'mfrpart',
    'mfgpartnumber',
    'partnumber',
  ],
  manufacturer: ['manufacturer', 'mfr', 'mfg'],
  datasheet: ['datasheet', 'datasheeturl', 'datasheetlink'],
  description: ['description', 'desc', 'comment'],
  quantity: ['qty', 'quantity', 'qnty', 'count', 'qtyperboard', 'qtyperpcb'],
};

const REQUIRED_FIELDS = ['reference', 'quantity'] as const;

/** Split a grouped reference cell such as `R1,R2 R3;R4` into refdes tokens. */
export function expandReferences(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

function err(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'error' };
}

function blocker(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'blocker' };
}

/**
 * Parse a KiCad BOM CSV (comma- or semicolon-delimited, auto-detected).
 *
 * Required columns: reference and quantity (matched case-insensitively via
 * aliases). If a required column is missing, the result carries structured
 * errors and zero rows — columns are never guessed. Grouped references are
 * expanded and quantity must equal the expanded refdes count, otherwise a
 * `qty-mismatch` blocker is recorded (the parsed line is kept).
 */
export function parseBomCsv(text: string): BomImportResult {
  const errors: ImportIssue[] = [];
  const blockers: ImportIssue[] = [];
  const bomLines: BomLine[] = [];

  if (text.trim() === '') {
    errors.push(err({ code: 'empty-input', message: 'BOM input is empty; nothing to parse.' }));
    return { bomLines, items: [], errors, blockers, ok: false };
  }

  const { rows, issues } = parseCsv(text);
  for (const issue of issues) {
    errors.push(err({ code: issue.code, message: issue.message, row: issue.line }));
  }
  if (issues.length > 0 || rows.length === 0) {
    if (rows.length === 0 && issues.length === 0) {
      errors.push(err({ code: 'empty-input', message: 'BOM input contains no rows.' }));
    }
    return { bomLines, items: [], errors, blockers, ok: false };
  }

  const header = rows[0];
  for (const field of findDuplicateHeaders(header.cells, BOM_ALIASES)) {
    errors.push(
      err({
        code: 'duplicate-header',
        message: `BOM header maps column "${field}" more than once; refusing to guess which column wins.`,
        row: header.line,
        field,
      }),
    );
  }
  const cols = mapHeaders(header.cells, BOM_ALIASES);

  for (const field of REQUIRED_FIELDS) {
    if (cols[field] < 0) {
      errors.push(
        err({
          code: 'missing-required-column',
          message: `Required BOM column "${field}" not found in header [${header.cells.join(', ')}].`,
          row: header.line,
          field,
        }),
      );
    }
  }
  if (errors.length > 0) {
    return { bomLines, items: [], errors, blockers, ok: false };
  }

  const seenRefdes = new Map<string, number>();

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

    const rawReference = cellAt(row.cells, cols.reference) ?? '';
    const refdes = expandReferences(rawReference);
    const invalidRef = refdes.find((ref) => !/^[A-Za-z#][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*$/.test(ref));
    if (invalidRef !== undefined) {
      errors.push(
        err({
          code: 'invalid-reference',
          message: `Reference token "${invalidRef}" is not a valid designator (letters then digits, e.g. R12); row skipped.`,
          row: row.line,
          field: 'reference',
          refdes: invalidRef,
        }),
      );
      continue;
    }
    if (refdes.length === 0) {
      errors.push(
        err({
          code: 'empty-reference',
          message: 'Reference cell is empty; row skipped.',
          row: row.line,
          field: 'reference',
        }),
      );
      continue;
    }

    const rawQty = cellAt(row.cells, cols.quantity);
    const quantity =
      rawQty !== null && /^\d+$/.test(rawQty) ? Number(rawQty) : Number.NaN;
    if (!Number.isInteger(quantity) || quantity < 0) {
      errors.push(
        err({
          code: 'invalid-quantity',
          message: `Quantity "${rawQty ?? ''}" is not a non-negative integer; row skipped.`,
          row: row.line,
          field: 'quantity',
        }),
      );
      continue;
    }

    const line: BomLine = {
      refdes,
      value: cellAt(row.cells, cols.value),
      footprint: cellAt(row.cells, cols.footprint),
      mpn: cellAt(row.cells, cols.mpn),
      manufacturer: cellAt(row.cells, cols.manufacturer),
      datasheet: cellAt(row.cells, cols.datasheet),
      description: cellAt(row.cells, cols.description),
      quantity,
      row: row.line,
      rawReference,
    };
    bomLines.push(line);

    if (quantity !== refdes.length) {
      blockers.push(
        blocker({
          code: 'qty-mismatch',
          message: `Quantity ${quantity} does not match ${refdes.length} reference(s) (${rawReference}).`,
          row: row.line,
          field: 'quantity',
        }),
      );
    }

    const withinLine = new Set<string>();
    for (const ref of refdes) {
      if (withinLine.has(ref)) {
        blockers.push(
          blocker({
            code: 'duplicate-refdes-in-line',
            message: `Reference "${ref}" appears more than once in this BOM line.`,
            row: row.line,
            refdes: ref,
          }),
        );
      }
      withinLine.add(ref);
      const firstLine = seenRefdes.get(ref);
      if (firstLine !== undefined && firstLine !== row.line) {
        blockers.push(
          blocker({
            code: 'duplicate-refdes-in-bom',
            message: `Reference "${ref}" also appears on BOM line ${firstLine}.`,
            row: row.line,
            refdes: ref,
          }),
        );
      } else {
        seenRefdes.set(ref, row.line);
      }
    }
  }

  if (bomLines.length === 0 && errors.length === 0) {
    blockers.push(blocker({ code: 'no-data-rows', message: 'BOM has a header but no data rows.' }));
  }

  const items: BomItem[] = bomLines.flatMap((line) =>
    line.refdes.map((ref) => ({
      refdes: ref,
      value: line.value,
      footprint: line.footprint,
      mpn: line.mpn,
      manufacturer: line.manufacturer,
      datasheet: line.datasheet,
      description: line.description,
      row: line.row,
    })),
  );

  return {
    bomLines,
    items,
    errors,
    blockers,
    ok: errors.length === 0 && blockers.length === 0,
  };
}
