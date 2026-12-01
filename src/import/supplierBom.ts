import { expandReferences } from './bom';
import { cellAt, findDuplicateHeaders, isBlankRow, mapHeaders, parseCsv } from './csv';
import type { BomImportResult, ImportIssue } from './types';

/** One parsed JLCPCB/LCSC assembly BOM line. Designators are expanded. */
export interface SupplierBomLine {
  designators: string[];
  comment: string | null;
  footprint: string | null;
  /** LCSC stock code exactly as written in the file, validated as `C<digits>`. */
  lcscPart: string;
}

export interface SupplierBomResult {
  ok: boolean;
  errors: ImportIssue[];
  blockers: ImportIssue[];
  lines: SupplierBomLine[];
}

export interface SupplierEnrichmentResult {
  /** Plain record of BOM refdes -> validated LCSC part code. */
  matches: Record<string, string>;
  /**
   * Blocker codes as `<code>:<refdes>` strings (the refdes suffix is omitted
   * for blockers that are not about a single designator).
   */
  blockers: string[];
}

const SUPPLIER_ALIASES: Readonly<Record<string, readonly string[]>> = {
  comment: ['comment'],
  designator: ['designator', 'designators'],
  footprint: ['footprint'],
  // `normalizeHeader` keeps a trailing `#`, so `LCSC Part #` normalizes to
  // `lcscpart#` and `JLCPCB Part #` to `jlcpcbpart#`; both forms are listed.
  lcscPart: [
    'lcscpart#',
    'lcscpart',
    'lcscpartno',
    'lcscpartnumber',
    'jlcpcbpart#',
    'jlcpcbpart',
    'jlcpcbpartno',
    'jlcpcbpartnumber',
  ],
};

const REQUIRED_FIELDS = ['comment', 'designator', 'footprint', 'lcscPart'] as const;

const LCSC_PART_RE = /^C\d+$/;
const DESIGNATOR_RE = /^[A-Za-z#][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*$/;

function err(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'error' };
}

function blocker(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'blocker' };
}

/**
 * Parse a JLCPCB/LCSC assembly BOM CSV.
 *
 * Required columns (case-insensitive, via aliases): Comment, Designator,
 * Footprint, and LCSC Part # (`lcscpart` / `lcscpartno` / `jlcpcbpart`).
 * Grouped designators such as `"R1,R2,R3"` are expanded. Every LCSC code
 * must match /^C\d+$/ exactly as written — a bad code is an
 * `invalid-lcsc-part` error for that row and the row is skipped; codes are
 * never normalized, guessed, or invented. Structural CSV problems fail
 * closed with zero lines, exactly like `parseBomCsv`.
 */
export function parseSupplierBom(text: string): SupplierBomResult {
  const errors: ImportIssue[] = [];
  const blockers: ImportIssue[] = [];
  const lines: SupplierBomLine[] = [];

  if (text.trim() === '') {
    errors.push(err({ code: 'empty-input', message: 'Supplier BOM input is empty; nothing to parse.' }));
    return { ok: false, errors, blockers, lines };
  }

  const { rows, issues } = parseCsv(text);
  for (const issue of issues) {
    errors.push(err({ code: issue.code, message: issue.message, row: issue.line }));
  }
  if (issues.length > 0 || rows.length === 0) {
    if (rows.length === 0 && issues.length === 0) {
      errors.push(err({ code: 'empty-input', message: 'Supplier BOM input contains no rows.' }));
    }
    return { ok: false, errors, blockers, lines };
  }

  const header = rows[0];
  for (const field of findDuplicateHeaders(header.cells, SUPPLIER_ALIASES)) {
    errors.push(
      err({
        code: 'duplicate-header',
        message: `Supplier BOM header maps column "${field}" more than once; refusing to guess which column wins.`,
        row: header.line,
        field,
      }),
    );
  }
  const cols = mapHeaders(header.cells, SUPPLIER_ALIASES);

  for (const field of REQUIRED_FIELDS) {
    if (cols[field] < 0) {
      errors.push(
        err({
          code: 'missing-required-column',
          message: `Required supplier BOM column "${field}" not found in header [${header.cells.join(', ')}].`,
          row: header.line,
          field,
        }),
      );
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors, blockers, lines };
  }

  const seenDesignators = new Map<string, number>();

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

    const rawDesignator = cellAt(row.cells, cols.designator) ?? '';
    const designators = expandReferences(rawDesignator);
    if (designators.length === 0) {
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
    const invalidDesignator = designators.find((d) => !DESIGNATOR_RE.test(d));
    if (invalidDesignator !== undefined) {
      errors.push(
        err({
          code: 'invalid-designator',
          message: `Designator token "${invalidDesignator}" is not a valid designator (letters then digits, e.g. R12); row skipped.`,
          row: row.line,
          field: 'designator',
          refdes: invalidDesignator,
        }),
      );
      continue;
    }

    const lcscPart = cellAt(row.cells, cols.lcscPart);
    if (lcscPart === null || !LCSC_PART_RE.test(lcscPart)) {
      errors.push(
        err({
          code: 'invalid-lcsc-part',
          message: `LCSC part "${lcscPart ?? ''}" does not match /^C\\d+$/ (a capital C followed by digits, e.g. C25804); row skipped.`,
          row: row.line,
          field: 'lcscPart',
        }),
      );
      continue;
    }

    lines.push({
      designators,
      comment: cellAt(row.cells, cols.comment),
      footprint: cellAt(row.cells, cols.footprint),
      lcscPart,
    });

    const withinLine = new Set<string>();
    for (const designator of designators) {
      if (withinLine.has(designator)) {
        blockers.push(
          blocker({
            code: 'duplicate-designator-in-line',
            message: `Designator "${designator}" appears more than once in this supplier BOM line.`,
            row: row.line,
            refdes: designator,
          }),
        );
      }
      withinLine.add(designator);
      const firstLine = seenDesignators.get(designator);
      if (firstLine !== undefined && firstLine !== row.line) {
        blockers.push(
          blocker({
            code: 'duplicate-designator-in-supplier-bom',
            message: `Designator "${designator}" also appears on supplier BOM line ${firstLine}.`,
            row: row.line,
            refdes: designator,
          }),
        );
      } else {
        seenDesignators.set(designator, row.line);
      }
    }
  }

  if (lines.length === 0 && errors.length === 0) {
    blockers.push(
      blocker({ code: 'no-data-rows', message: 'Supplier BOM has a header but no data rows.' }),
    );
  }

  return { ok: errors.length === 0 && blockers.length === 0, errors, blockers, lines };
}

type SupplierInput = SupplierBomResult | readonly SupplierBomLine[];

function supplierLinesOf(input: SupplierInput): readonly SupplierBomLine[] {
  return 'lines' in input ? input.lines : input;
}

/**
 * Match every BOM refdes to its supplier (LCSC) part code.
 *
 * Returns a plain `refdes -> lcscPart` record containing only refdes that
 * appear in both inputs. Blocker strings (`<code>:<refdes>`) are emitted:
 * `bom-refdes-missing-from-supplier-bom` for each BOM refdes with no
 * supplier entry, and `supplier-designator-missing-from-bom` for each
 * supplier designator with no BOM entry. Upstream import errors/blockers
 * are propagated as `bom:<code>` / `supplier-bom:<code>` so enrichment over
 * a failed import can never look clean, a supplier designator claimed by
 * two different LCSC codes yields `conflicting-supplier-lcsc-part` (the
 * first code is kept, never overwritten), and two empty inputs yield
 * `empty-supplier-enrichment` instead of a vacuous pass.
 */
export function enrichBomWithSupplier(
  bom: BomImportResult,
  supplier: SupplierInput,
): SupplierEnrichmentResult {
  const matches: Record<string, string> = {};
  const blockers: string[] = [];

  for (const issue of [...bom.errors, ...bom.blockers]) {
    blockers.push(`bom:${issue.code}`);
  }
  if ('lines' in supplier) {
    for (const issue of [...supplier.errors, ...supplier.blockers]) {
      blockers.push(`supplier-bom:${issue.code}`);
    }
  }

  const bomRefdes: string[] = [];
  const bomSet = new Set<string>();
  for (const line of bom.bomLines) {
    for (const ref of line.refdes) {
      const key = ref.trim();
      if (key !== '' && !bomSet.has(key)) {
        bomSet.add(key);
        bomRefdes.push(key);
      }
    }
  }

  const supplierByDesignator = new Map<string, string>();
  const supplierOrder: string[] = [];
  for (const line of supplierLinesOf(supplier)) {
    for (const designator of line.designators) {
      const key = designator.trim();
      if (key === '') continue;
      const existing = supplierByDesignator.get(key);
      if (existing === undefined) {
        supplierByDesignator.set(key, line.lcscPart);
        supplierOrder.push(key);
      } else if (existing !== line.lcscPart) {
        blockers.push(`conflicting-supplier-lcsc-part:${key}`);
      }
    }
  }

  if (bomRefdes.length === 0 && supplierOrder.length === 0) {
    blockers.push('empty-supplier-enrichment');
  }

  for (const ref of bomRefdes) {
    const lcscPart = supplierByDesignator.get(ref);
    if (lcscPart === undefined) {
      blockers.push(`bom-refdes-missing-from-supplier-bom:${ref}`);
    } else {
      matches[ref] = lcscPart;
    }
  }
  for (const designator of supplierOrder) {
    if (!bomSet.has(designator)) {
      blockers.push(`supplier-designator-missing-from-bom:${designator}`);
    }
  }

  return { matches, blockers };
}
