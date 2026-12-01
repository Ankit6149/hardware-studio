import { describe, it, expect } from 'vitest';
import {
  parseBomCsv,
  parseCplCsv,
  crossCheckBomCpl,
  classifyFile,
  classifyFiles,
  detectDelimiter,
  parseCsv,
} from '../import/index';

// --- Fixtures ---------------------------------------------------------------

const BOM_SEMICOLON = [
  '"Reference";"Value";"Footprint";"Qty";"ManufacturerPart";"Manufacturer";"Datasheet"',
  '"R1,R2,R3";"10k";"Resistor_SMD:R_0603_1608Metric";"3";"RC0603FR-0710KL";"Yageo";"https://example.test/rc.pdf"',
  '"C1";"100nF, 50V";"Capacitor_SMD:C_0603_1608Metric";"1";"CL10B104KB8NNNC";"Samsung";""',
].join('\n');

const BOM_COMMA_CRLF = [
  'Reference,Value,Footprint,qty,MPN,Description',
  '"U1",ESP32-S3,Package_DFN_QFN:QFN-56,1,ESP32-S3,"MCU, dual-core, Wi-Fi"',
  '"R4, R5",4.7k,Resistor_SMD:R_0603_1608Metric,2,RC0603FR-074K7L,pull-ups',
].join('\r\n');

const CPL_COMMA = [
  'Designator,Val,Package,Mid X,Mid Y,Rotation,Layer',
  '"R1","10k","R_0603",110.49,55.245,90,top',
  '"R2","10k","R_0603",112.00,55.245,90,top',
  '"R3","10k","R_0603",113.51,55.245,-90,bottom',
  '"C1","100nF","C_0603",100.00,60.00,0,top',
].join('\n');

const CPL_LEGACY = [
  'Ref,Val,Package,PosX,PosY,Rot,Side',
  'U1,ESP32-S3,QFN-56,50.8mm,40.64mm,180deg,Front',
].join('\n');

// --- CSV core -----------------------------------------------------------------

describe('parseCsv', () => {
  it('handles quoted fields, escaped quotes and embedded newlines', () => {
    const { rows } = parseCsv('a,b\n"say ""hi""","line1\nline2"');
    expect(rows[1].cells).toEqual(['say "hi"', 'line1\nline2']);
    expect(rows[1].line).toBe(2);
  });

  it('auto-detects semicolon delimiter ignoring quoted commas', () => {
    expect(detectDelimiter(BOM_SEMICOLON)).toBe(';');
    expect(detectDelimiter(BOM_COMMA_CRLF)).toBe(',');
  });
});

// --- BOM ------------------------------------------------------------------------

describe('parseBomCsv', () => {
  it('parses semicolon KiCad BOM and expands grouped references', () => {
    const r = parseBomCsv(BOM_SEMICOLON);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.bomLines).toHaveLength(2);
    expect(r.bomLines[0].refdes).toEqual(['R1', 'R2', 'R3']);
    expect(r.bomLines[0].quantity).toBe(3);
    expect(r.bomLines[0].mpn).toBe('RC0603FR-0710KL');
    expect(r.bomLines[0].manufacturer).toBe('Yageo');
    expect(r.items.map((i) => i.refdes)).toEqual(['R1', 'R2', 'R3', 'C1']);
  });

  it('keeps quoted commas inside values (no column shift)', () => {
    const r = parseBomCsv(BOM_SEMICOLON);
    expect(r.bomLines[1].value).toBe('100nF, 50V');
    expect(r.bomLines[1].datasheet).toBeNull();
  });

  it('parses comma BOM with CRLF and case-insensitive qty header', () => {
    const r = parseBomCsv(BOM_COMMA_CRLF);
    expect(r.ok).toBe(true);
    expect(r.bomLines[0].description).toBe('MCU, dual-core, Wi-Fi');
    expect(r.bomLines[1].refdes).toEqual(['R4', 'R5']);
  });

  it('flags qty mismatch as a blocker but keeps the parsed line', () => {
    const r = parseBomCsv('Reference,Value,Qty\n"R1,R2",10k,3');
    expect(r.bomLines).toHaveLength(1);
    expect(r.ok).toBe(false);
    expect(r.blockers.map((b) => b.code)).toContain('qty-mismatch');
  });

  it('returns structured errors and zero rows when a required column is missing', () => {
    const r = parseBomCsv('Value,Footprint\n10k,R_0603');
    expect(r.bomLines).toEqual([]);
    expect(r.items).toEqual([]);
    expect(r.errors.map((e) => e.code)).toEqual([
      'missing-required-column',
      'missing-required-column',
    ]);
    expect(r.errors.map((e) => e.field)).toEqual(['reference', 'quantity']);
    for (const e of r.errors) {
      expect(typeof e.code).toBe('string');
      expect(e.message.length).toBeGreaterThan(0);
    }
  });

  it('rejects empty input instead of inventing rows', () => {
    const r = parseBomCsv('   ');
    expect(r.bomLines).toEqual([]);
    expect(r.errors[0].code).toBe('empty-input');
    expect(r.ok).toBe(false);
  });

  it('reports malformed rows and non-integer quantities per row', () => {
    const bom = [
      'Reference,Value,Qty',
      'R1,10k,1',
      'R2,10k', // short row
      'R3,10k,abc', // bad qty
      ',10k,1', // empty reference
    ].join('\n');
    const r = parseBomCsv(bom);
    expect(r.bomLines.map((l) => l.rawReference)).toEqual(['R1']);
    expect(r.errors.map((e) => e.code)).toEqual([
      'malformed-row',
      'invalid-quantity',
      'empty-reference',
    ]);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5]);
  });

  it('accepts header aliases (Designator / Manufacturer Part Number / Quantity)', () => {
    const r = parseBomCsv(
      'Designator,Value,Quantity,Manufacturer Part Number\nJ1,USB-C,1,USB4105-GF-A',
    );
    expect(r.ok).toBe(true);
    expect(r.bomLines[0].refdes).toEqual(['J1']);
    expect(r.bomLines[0].mpn).toBe('USB4105-GF-A');
  });

  it('flags a refdes repeated across two BOM lines', () => {
    const r = parseBomCsv('Reference,Value,Qty\nR1,10k,1\n"R1,R9",10k,2');
    expect(r.blockers.map((b) => b.code)).toContain('duplicate-refdes-in-bom');
    expect(r.blockers.find((b) => b.code === 'duplicate-refdes-in-bom')?.refdes).toBe('R1');
  });
});

// --- CPL --------------------------------------------------------------------------

describe('parseCplCsv', () => {
  it('parses KiCad position file with numeric coordinates and layers', () => {
    const r = parseCplCsv(CPL_COMMA);
    expect(r.ok).toBe(true);
    expect(r.cplLines).toHaveLength(4);
    expect(r.cplLines[0]).toMatchObject({
      designator: 'R1',
      midX: 110.49,
      midY: 55.245,
      rotation: 90,
      layer: 'top',
    });
    expect(r.cplLines[2].layer).toBe('bottom');
    expect(r.cplLines[2].rotation).toBe(-90);
  });

  it('accepts legacy Ref/PosX/Rot/Side headers and unit suffixes', () => {
    const r = parseCplCsv(CPL_LEGACY);
    expect(r.ok).toBe(true);
    expect(r.cplLines[0].midX).toBeCloseTo(50.8);
    expect(r.cplLines[0].rotation).toBe(180);
    expect(r.cplLines[0].layer).toBe('top');
  });

  it('reports per-row numeric errors and skips only the bad rows', () => {
    const cpl = [
      'Designator,Mid X,Mid Y,Rotation,Layer',
      'R1,10,20,0,top',
      'R2,ten,20,0,top',
      'R3,10,,0,top',
    ].join('\n');
    const r = parseCplCsv(cpl);
    expect(r.cplLines.map((l) => l.designator)).toEqual(['R1']);
    expect(r.errors.map((e) => e.code)).toEqual(['invalid-number', 'invalid-number']);
    expect(r.errors.map((e) => e.field)).toEqual(['midX', 'midY']);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4]);
  });

  it('returns structured errors and zero rows when rotation column is absent', () => {
    const r = parseCplCsv('Designator,Mid X,Mid Y,Layer\nR1,1,2,top');
    expect(r.cplLines).toEqual([]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].code).toBe('missing-required-column');
    expect(r.errors[0].field).toBe('rotation');
  });

  it('flags duplicate designators and unrecognized layers as blockers', () => {
    const cpl = [
      'Designator,Mid X,Mid Y,Rotation,Layer',
      'R1,10,20,0,top',
      'R1,30,20,0,inner1',
    ].join('\n');
    const r = parseCplCsv(cpl);
    expect(r.cplLines).toHaveLength(2);
    expect(r.blockers.map((b) => b.code).sort()).toEqual([
      'duplicate-designator-in-cpl',
      'unrecognized-layer',
    ]);
  });
});

// --- Cross-check -------------------------------------------------------------------

describe('crossCheckBomCpl', () => {
  it('is clean when BOM and CPL describe the same refdes set', () => {
    const r = crossCheckBomCpl(parseBomCsv(BOM_SEMICOLON), parseCplCsv(CPL_COMMA));
    expect(r.ok).toBe(true);
    expect(r.matchedRefdes).toEqual(['C1', 'R1', 'R2', 'R3']);
    expect(r.bomOnlyRefdes).toEqual([]);
    expect(r.cplOnlyRefdes).toEqual([]);
  });

  it('blocks refdes present in BOM but missing from CPL, and vice versa', () => {
    const bom = parseBomCsv('Reference,Value,Qty\n"R1,R2,D1",10k,3');
    const cpl = parseCplCsv(
      'Designator,Mid X,Mid Y,Rotation,Layer\nR1,1,2,0,top\nU9,3,4,0,top',
    );
    const r = crossCheckBomCpl(bom, cpl);
    expect(r.ok).toBe(false);
    expect(r.bomOnlyRefdes).toEqual(['D1', 'R2']);
    expect(r.cplOnlyRefdes).toEqual(['U9']);
    expect(r.blockers.map((b) => b.code).sort()).toEqual([
      'bom-refdes-missing-from-cpl',
      'bom-refdes-missing-from-cpl',
      'cpl-designator-missing-from-bom',
    ]);
  });

  it('flags duplicate refdes even when passed raw line arrays', () => {
    const bom = parseBomCsv('Reference,Value,Qty\n"R1,R1",10k,2');
    const cpl = parseCplCsv('Designator,Mid X,Mid Y,Rotation,Layer\nR1,1,2,0,top');
    const r = crossCheckBomCpl(bom.bomLines, cpl.cplLines);
    expect(r.blockers.map((b) => b.code)).toContain('duplicate-refdes-in-bom');
  });
});

// --- File classification ---------------------------------------------------------------

describe('classifyFile', () => {
  it('classifies the specified extension sets', () => {
    expect(classifyFile('board.gbr')).toBe('gerber');
    expect(classifyFile('board-F_Cu.gtl')).toBe('gerber');
    expect(classifyFile('board-B_Cu.gbl')).toBe('gerber');
    expect(classifyFile('board-F_Mask.gts')).toBe('gerber');
    expect(classifyFile('board-B_Mask.gbs')).toBe('gerber');
    expect(classifyFile('board-F_Silkscreen.gto')).toBe('gerber');
    expect(classifyFile('board-B_Silkscreen.gbo')).toBe('gerber');
    expect(classifyFile('board-Edge_Cuts.gm1')).toBe('gerber');
    expect(classifyFile('board.gko')).toBe('gerber');
    expect(classifyFile('board-PTH.drl')).toBe('drill');
    expect(classifyFile('board.xln')).toBe('drill');
    expect(classifyFile('enclosure.step')).toBe('step');
    expect(classifyFile('enclosure.STP')).toBe('step');
    expect(classifyFile('model.glb')).toBe('glb');
    expect(classifyFile('model.gltf')).toBe('glb');
  });

  it('returns other for unknown or extensionless names (never guesses)', () => {
    expect(classifyFile('readme.md')).toBe('other');
    expect(classifyFile('bom.csv')).toBe('other');
    expect(classifyFile('noextension')).toBe('other');
    expect(classifyFile('.gbr')).toBe('other');
    expect(classifyFile('C:\\files\\board.GBR')).toBe('gerber');
  });

  it('classifyFiles returns spine-friendly records', () => {
    expect(classifyFiles(['a.gtl', 'b.step', 'c.txt'])).toEqual([
      { name: 'a.gtl', kind: 'gerber', extension: '.gtl' },
      { name: 'b.step', kind: 'step', extension: '.step' },
      { name: 'c.txt', kind: 'other', extension: '.txt' },
    ]);
  });
});

// --- Regression: adversarial audit findings (fail-closed, never guess) --------

describe('audit regressions', () => {
  it('converts inch and mil CPL coordinates to mm instead of stripping units', () => {
    const r = parseCplCsv(['Designator,Mid X,Mid Y,Rotation,Layer', 'R1,2in,1000mil,90,top'].join('\n'));
    expect(r.ok).toBe(true);
    expect(r.cplLines[0].midX).toBeCloseTo(50.8, 6);
    expect(r.cplLines[0].midY).toBeCloseTo(25.4, 6);
  });

  it('rejects unterminated quotes instead of silently merging rows', () => {
    const r = parseBomCsv(['Reference,Qty', 'R1,"unterminated'].join('\n'));
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it('rejects content after a closing quote', () => {
    const r = parseBomCsv(['Reference,Qty', '"R1"xyz,1'].join('\n'));
    expect(r.ok).toBe(false);
  });

  it('rejects a grouped CPL designator as a bogus single designator', () => {
    const r = parseCplCsv(['Designator,Mid X,Mid Y,Rotation,Layer', '"R1,R2",1,2,0,top'].join('\n'));
    expect(r.ok).toBe(false);
    expect(r.cplLines).toHaveLength(0);
  });

  it('rejects garbage BOM reference tokens', () => {
    const r = parseBomCsv(['Reference,Qty', '***,1'].join('\n'));
    expect(r.ok).toBe(false);
  });

  it('cross-check never passes vacuously on failed/empty imports', () => {
    const r = crossCheckBomCpl(parseBomCsv(''), parseCplCsv(''));
    expect(r.ok).toBe(false);
    expect(r.blockers.length).toBeGreaterThan(0);
  });

  it('cross-check propagates upstream BOM blockers', () => {
    const bom = parseBomCsv(['Reference,Qty', 'R1,5'].join('\n'));
    const cpl = parseCplCsv(['Designator,Mid X,Mid Y,Rotation,Layer', 'R1,1,2,0,top'].join('\n'));
    expect(crossCheckBomCpl(bom, cpl).ok).toBe(false);
  });

  it('tolerates a leading blank line and still detects semicolons', () => {
    const r = parseBomCsv(['', 'Reference;Qty', 'R1;1'].join('\n'));
    expect(r.ok).toBe(true);
    expect(r.bomLines).toHaveLength(1);
  });

  it('accepts parenthesised headers like Mid X (mm)', () => {
    const r = parseCplCsv(['Designator,Mid X (mm),Mid Y (mm),Rotation,Layer', 'R1,10,20,0,top'].join('\n'));
    expect(r.ok).toBe(true);
    expect(r.cplLines[0].midX).toBe(10);
  });

  it('rejects non-decimal quantity formats', () => {
    expect(parseBomCsv(['Reference,Qty', 'R1,1e1'].join('\n')).ok).toBe(false);
    expect(parseBomCsv(['Reference,Qty', 'R1,0x2'].join('\n')).ok).toBe(false);
  });

  it('classifies high inner-layer Gerbers and NC drill files', () => {
    expect(classifyFile('board-In30_Cu.g30')).toBe('gerber');
    expect(classifyFile('board.drl.nc')).toBe('drill');
  });
});
