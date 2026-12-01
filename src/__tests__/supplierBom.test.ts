import { describe, it, expect } from 'vitest';
import { parseBomCsv, parseSupplierBom, enrichBomWithSupplier } from '../import/index';

// --- Fixtures ---------------------------------------------------------------

/** Realistic JLCPCB SMT assembly BOM (Comment / Designator / Footprint / LCSC Part #). */
const JLC_BOM = [
  'Comment,Designator,Footprint,LCSC Part #',
  '"10k 1%","R1,R2,R3",0603,C25804',
  '"100nF, 50V",C1,0603,C14663',
  '"ESP32-S3R8",U1,QFN-56,C2913202',
].join('\n');

/** KiCad BOM covering exactly the JLC designators above. */
const KICAD_BOM_FULL = [
  'Reference,Value,Footprint,Qty',
  '"R1,R2,R3",10k,Resistor_SMD:R_0603_1608Metric,3',
  'C1,100nF,Capacitor_SMD:C_0603_1608Metric,1',
  'U1,ESP32-S3,Package_DFN_QFN:QFN-56,1',
].join('\n');

// --- parseSupplierBom -------------------------------------------------------

describe('parseSupplierBom', () => {
  it('parses a realistic JLCPCB BOM and expands grouped designators', () => {
    const r = parseSupplierBom(JLC_BOM);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.blockers).toEqual([]);
    expect(r.lines).toEqual([
      { designators: ['R1', 'R2', 'R3'], comment: '10k 1%', footprint: '0603', lcscPart: 'C25804' },
      { designators: ['C1'], comment: '100nF, 50V', footprint: '0603', lcscPart: 'C14663' },
      { designators: ['U1'], comment: 'ESP32-S3R8', footprint: 'QFN-56', lcscPart: 'C2913202' },
    ]);
  });

  it('accepts LCSC header aliases (LCSC Part No. / JLCPCB Part #)', () => {
    const byNo = parseSupplierBom(
      'Comment,Designator,Footprint,LCSC Part No.\n"10k",R1,0603,C25804',
    );
    expect(byNo.ok).toBe(true);
    expect(byNo.lines[0].lcscPart).toBe('C25804');

    const byJlc = parseSupplierBom(
      'Comment,Designator,Footprint,JLCPCB Part #\n"10k",R1,0603,C25804',
    );
    expect(byJlc.ok).toBe(true);
    expect(byJlc.lines[0].lcscPart).toBe('C25804');
  });

  it('rejects bad LCSC codes per row and never invents a replacement', () => {
    const bom = [
      'Comment,Designator,Footprint,LCSC Part #',
      '"10k",R1,0603,C25804', // good
      '"10k",R2,0603,C25A04', // letter inside digits
      '"10k",R3,0603,c25804', // lowercase c is not normalized into validity
      '"10k",R4,0603,25804', // missing leading C
      '"10k",R5,0603,', // empty
    ].join('\n');
    const r = parseSupplierBom(bom);
    expect(r.ok).toBe(false);
    expect(r.lines).toEqual([
      { designators: ['R1'], comment: '10k', footprint: '0603', lcscPart: 'C25804' },
    ]);
    expect(r.errors.map((e) => e.code)).toEqual([
      'invalid-lcsc-part',
      'invalid-lcsc-part',
      'invalid-lcsc-part',
      'invalid-lcsc-part',
    ]);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5, 6]);
    expect(r.errors.every((e) => e.field === 'lcscPart')).toBe(true);
  });

  it('returns structured errors and zero lines when a required column is missing', () => {
    const r = parseSupplierBom('Comment,Designator,Footprint\n"10k",R1,0603');
    expect(r.ok).toBe(false);
    expect(r.lines).toEqual([]);
    expect(r.errors.map((e) => e.code)).toEqual(['missing-required-column']);
    expect(r.errors[0].field).toBe('lcscPart');
  });

  it('fails closed on structural CSV problems and empty input', () => {
    const unterminated = parseSupplierBom(
      'Comment,Designator,Footprint,LCSC Part #\n"10k,R1,0603,C25804',
    );
    expect(unterminated.ok).toBe(false);
    expect(unterminated.lines).toEqual([]);
    expect(unterminated.errors[0].code).toBe('unterminated-quote');

    const empty = parseSupplierBom('   ');
    expect(empty.ok).toBe(false);
    expect(empty.lines).toEqual([]);
    expect(empty.errors[0].code).toBe('empty-input');
  });

  it('flags a designator repeated across two supplier lines as a blocker', () => {
    const bom = [
      'Comment,Designator,Footprint,LCSC Part #',
      '"10k",R1,0603,C25804',
      '"4.7k","R1,R2",0603,C23162',
    ].join('\n');
    const r = parseSupplierBom(bom);
    expect(r.ok).toBe(false);
    expect(r.lines).toHaveLength(2);
    expect(r.blockers.map((b) => b.code)).toEqual(['duplicate-designator-in-supplier-bom']);
    expect(r.blockers[0].refdes).toBe('R1');
  });
});

// --- enrichBomWithSupplier ----------------------------------------------------

describe('enrichBomWithSupplier', () => {
  it('matches every BOM refdes when supplier coverage is full', () => {
    const bom = parseBomCsv(KICAD_BOM_FULL);
    expect(bom.ok).toBe(true);
    const r = enrichBomWithSupplier(bom, parseSupplierBom(JLC_BOM));
    expect(r.matches).toEqual({
      R1: 'C25804',
      R2: 'C25804',
      R3: 'C25804',
      C1: 'C14663',
      U1: 'C2913202',
    });
    expect(r.blockers).toEqual([]);
  });

  it('reports exact blocker codes for partial coverage in both directions', () => {
    // BOM has D1 with no supplier entry; supplier has Q9 with no BOM entry.
    const bom = parseBomCsv(
      [
        'Reference,Value,Footprint,Qty',
        '"R1,R2,R3",10k,Resistor_SMD:R_0603_1608Metric,3',
        'C1,100nF,Capacitor_SMD:C_0603_1608Metric,1',
        'U1,ESP32-S3,Package_DFN_QFN:QFN-56,1',
        'D1,RED,LED_SMD:LED_0603,1',
      ].join('\n'),
    );
    const supplier = parseSupplierBom(
      [
        'Comment,Designator,Footprint,LCSC Part #',
        '"10k 1%","R1,R2,R3",0603,C25804',
        '"100nF, 50V",C1,0603,C14663',
        '"ESP32-S3R8",U1,QFN-56,C2913202',
        '"2N7002",Q9,SOT-23,C8545',
      ].join('\n'),
    );
    expect(bom.ok).toBe(true);
    expect(supplier.ok).toBe(true);

    const r = enrichBomWithSupplier(bom, supplier);
    expect(r.matches).toEqual({
      R1: 'C25804',
      R2: 'C25804',
      R3: 'C25804',
      C1: 'C14663',
      U1: 'C2913202',
    });
    expect(r.blockers).toEqual([
      'bom-refdes-missing-from-supplier-bom:D1',
      'supplier-designator-missing-from-bom:Q9',
    ]);
  });

  it('propagates supplier parse errors and leaves the refdes unmatched', () => {
    // R1..R3 have a bad LCSC code, so that supplier row is dropped by the
    // parser; enrichment must surface both the upstream error and the gaps.
    const supplier = parseSupplierBom(
      [
        'Comment,Designator,Footprint,LCSC Part #',
        '"10k 1%","R1,R2,R3",0603,NOT-A-CODE',
        '"100nF, 50V",C1,0603,C14663',
        '"ESP32-S3R8",U1,QFN-56,C2913202',
      ].join('\n'),
    );
    const r = enrichBomWithSupplier(parseBomCsv(KICAD_BOM_FULL), supplier);
    expect(r.matches).toEqual({ C1: 'C14663', U1: 'C2913202' });
    expect(r.blockers).toEqual([
      'supplier-bom:invalid-lcsc-part',
      'bom-refdes-missing-from-supplier-bom:R1',
      'bom-refdes-missing-from-supplier-bom:R2',
      'bom-refdes-missing-from-supplier-bom:R3',
    ]);
  });
});
