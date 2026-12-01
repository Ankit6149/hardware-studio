import type {
  BomImportResult,
  BomLine,
  CplImportResult,
  CplLine,
  CrossCheckResult,
  ImportIssue,
} from './types';

type BomInput = BomImportResult | readonly BomLine[];
type CplInput = CplImportResult | readonly CplLine[];

function bomLinesOf(input: BomInput): readonly BomLine[] {
  return 'bomLines' in input ? input.bomLines : input;
}

function cplLinesOf(input: CplInput): readonly CplLine[] {
  return 'cplLines' in input ? input.cplLines : input;
}

function blocker(issue: Omit<ImportIssue, 'severity'>): ImportIssue {
  return { ...issue, severity: 'blocker' };
}

/**
 * Cross-check expanded BOM refdes against CPL designators.
 *
 * Emits blockers for: refdes in the BOM with no CPL placement, designators
 * in the CPL with no BOM entry, and duplicate refdes within either file.
 * Refdes comparison is exact after trimming (designators are case-sensitive).
 */
export function crossCheckBomCpl(bom: BomInput, cpl: CplInput): CrossCheckResult {
  const blockers: ImportIssue[] = [];

  // A cross-check over failed imports must never pass: propagate upstream
  // errors/blockers, and refuse a vacuous pass over two empty inputs.
  if ('bomLines' in bom) {
    for (const issue of [...bom.errors, ...bom.blockers]) {
      blockers.push(blocker({ ...issue, code: `bom:${issue.code}` }));
    }
  }
  if ('cplLines' in cpl) {
    for (const issue of [...cpl.errors, ...cpl.blockers]) {
      blockers.push(blocker({ ...issue, code: `cpl:${issue.code}` }));
    }
  }

  const bomCounts = new Map<string, number>();
  for (const line of bomLinesOf(bom)) {
    for (const ref of line.refdes) {
      const key = ref.trim();
      if (key !== '') bomCounts.set(key, (bomCounts.get(key) ?? 0) + 1);
    }
  }

  const cplCounts = new Map<string, number>();
  for (const line of cplLinesOf(cpl)) {
    const key = line.designator.trim();
    if (key !== '') cplCounts.set(key, (cplCounts.get(key) ?? 0) + 1);
  }

  if (bomCounts.size === 0 && cplCounts.size === 0) {
    blockers.push(
      blocker({
        code: 'empty-cross-check',
        message: 'Both BOM and CPL are empty; there is nothing to verify, so this cannot pass.',
      }),
    );
  }

  for (const [ref, count] of bomCounts) {
    if (count > 1) {
      blockers.push(
        blocker({
          code: 'duplicate-refdes-in-bom',
          message: `Reference "${ref}" appears ${count} times in the BOM.`,
          refdes: ref,
        }),
      );
    }
  }
  for (const [ref, count] of cplCounts) {
    if (count > 1) {
      blockers.push(
        blocker({
          code: 'duplicate-refdes-in-cpl',
          message: `Designator "${ref}" appears ${count} times in the CPL.`,
          refdes: ref,
        }),
      );
    }
  }

  const bomOnlyRefdes: string[] = [];
  const cplOnlyRefdes: string[] = [];
  const matchedRefdes: string[] = [];

  for (const ref of bomCounts.keys()) {
    if (cplCounts.has(ref)) {
      matchedRefdes.push(ref);
    } else {
      bomOnlyRefdes.push(ref);
      blockers.push(
        blocker({
          code: 'bom-refdes-missing-from-cpl',
          message: `BOM reference "${ref}" has no CPL placement.`,
          refdes: ref,
        }),
      );
    }
  }
  for (const ref of cplCounts.keys()) {
    if (!bomCounts.has(ref)) {
      cplOnlyRefdes.push(ref);
      blockers.push(
        blocker({
          code: 'cpl-designator-missing-from-bom',
          message: `CPL designator "${ref}" has no BOM entry.`,
          refdes: ref,
        }),
      );
    }
  }

  matchedRefdes.sort();
  bomOnlyRefdes.sort();
  cplOnlyRefdes.sort();

  return {
    blockers,
    ok: blockers.length === 0,
    matchedRefdes,
    bomOnlyRefdes,
    cplOnlyRefdes,
  };
}
