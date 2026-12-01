import { describe, it, expect } from 'vitest';
import { parseStepMetadata } from '../import/index';

// --- Fixtures ---------------------------------------------------------------

const STEP_AP242_MM = [
  'ISO-10303-21;',
  'HEADER;',
  "FILE_DESCRIPTION((''),'2;1');",
  "FILE_NAME('bracket.step','2024-05-01T10:00:00',('Engineer'),('Hardware Studio'),'','','');",
  "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
  'ENDSEC;',
  'DATA;',
  "#10 = PRODUCT('BRKT-001','Mounting Bracket','',(#11));",
  "#12 = PRODUCT('HSG-002','Top Housing','',(#11));",
  '#20 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );',
  '#21 = ( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );',
  "#30 = CARTESIAN_POINT('',(0.,0.,0.));",
  "#31 = CARTESIAN_POINT('',(100.,50.,25.));",
  "#32 = CARTESIAN_POINT('',(-10.,5.5,2.5E1));",
  "#33 = CARTESIAN_POINT('corner',(50.,-20.,10.));",
  "#40 = MANIFOLD_SOLID_BREP('solid',#41);",
  "#41 = CLOSED_SHELL('',(#42,#43));",
  "#42 = ADVANCED_FACE('',(#44),#45,.T.);",
  "#43 = ADVANCED_FACE('',(#44),#45,.F.);",
  'ENDSEC;',
  'END-ISO-10303-21;',
].join('\n');

const STEP_AP214_INCH = [
  'ISO-10303-21;',
  'HEADER;',
  "FILE_DESCRIPTION((''),'2;1');",
  "FILE_NAME('plate.step','2024-05-01T10:00:00',(''),(''),'','','');",
  "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 }'));",
  'ENDSEC;',
  'DATA;',
  "#10 = PRODUCT('PLT-1','Base Plate','',(#11));",
  "#20 = ( CONVERSION_BASED_UNIT('INCH',.LENGTH_UNIT.,#21,#22) LENGTH_UNIT() NAMED_UNIT(*) );",
  '#24 = MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#20);',
  "#30 = CARTESIAN_POINT('',(0.,0.,0.));",
  "#31 = CARTESIAN_POINT('',(2.,1.,0.5));",
  "#40 = MANIFOLD_SOLID_BREP('',#41);",
  "#41 = CLOSED_SHELL('',(#42));",
  "#42 = ADVANCED_FACE('',(#43),#44,.T.);",
  'ENDSEC;',
  'END-ISO-10303-21;',
].join('\n');

const STEP_NO_UNIT = [
  'ISO-10303-21;',
  'HEADER;',
  "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
  'ENDSEC;',
  'DATA;',
  "#10 = PRODUCT('W-1','Widget','',(#11));",
  '#21 = ( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) );',
  "#30 = CARTESIAN_POINT('',(1.,2.,3.));",
  "#31 = CARTESIAN_POINT('',(4.,6.,3.));",
  'ENDSEC;',
  'END-ISO-10303-21;',
].join('\n');

const STEP_METRE = [
  'ISO-10303-21;',
  'HEADER;',
  "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 }'));",
  'ENDSEC;',
  'DATA;',
  '#20 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) );',
  "#30 = CARTESIAN_POINT('',(0.,0.,0.));",
  "#31 = CARTESIAN_POINT('',(1.5,0.25,0.));",
  'ENDSEC;',
  'END-ISO-10303-21;',
].join('\n');

// --- Happy path ---------------------------------------------------------------

describe('parseStepMetadata', () => {
  it('extracts schema, products, mm unit, point bounds and entity counts (AP242)', () => {
    const r = parseStepMetadata(STEP_AP242_MM);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.schema).toContain('AP242');
    expect(r.productNames).toEqual(['Mounting Bracket', 'Top Housing']);
    expect(r.lengthUnit).toEqual({ unit: 'mm', toMm: 1 });
    expect(r.pointBounds.pointCount).toBe(4);
    expect(r.pointBounds.min).toEqual([-10, -20, 0]);
    expect(r.pointBounds.max).toEqual([100, 50, 25]);
    expect(r.pointBounds.size).toEqual([110, 70, 25]);
    expect(r.pointBounds.minMm).toEqual([-10, -20, 0]);
    expect(r.pointBounds.maxMm).toEqual([100, 50, 25]);
    expect(r.pointBounds.sizeMm).toEqual([110, 70, 25]);
    expect(r.entityCounts).toEqual({
      closedShell: 1,
      advancedFace: 2,
      manifoldSolidBrep: 1,
    });
  });

  it('converts inch control points to millimetres (AP214)', () => {
    const r = parseStepMetadata(STEP_AP214_INCH);
    expect(r.ok).toBe(true);
    expect(r.schema).toContain('10303 214');
    expect(r.productNames).toEqual(['Base Plate']);
    expect(r.lengthUnit.unit).toBe('in');
    expect(r.lengthUnit.toMm).toBeCloseTo(25.4, 6);
    expect(r.pointBounds.min).toEqual([0, 0, 0]);
    expect(r.pointBounds.max).toEqual([2, 1, 0.5]);
    expect(r.pointBounds.maxMm?.[0]).toBeCloseTo(50.8, 6);
    expect(r.pointBounds.maxMm?.[1]).toBeCloseTo(25.4, 6);
    expect(r.pointBounds.maxMm?.[2]).toBeCloseTo(12.7, 6);
    expect(r.pointBounds.sizeMm?.[0]).toBeCloseTo(50.8, 6);
  });

  it('maps bare SI metre to m with a 1000x millimetre factor', () => {
    const r = parseStepMetadata(STEP_METRE);
    expect(r.ok).toBe(true);
    expect(r.lengthUnit).toEqual({ unit: 'm', toMm: 1000 });
    expect(r.pointBounds.maxMm).toEqual([1500, 250, 0]);
  });

  it('reports an unknown unit instead of guessing when no length unit exists', () => {
    const r = parseStepMetadata(STEP_NO_UNIT);
    expect(r.ok).toBe(true);
    expect(r.lengthUnit).toEqual({ unit: 'unknown', toMm: null });
    expect(r.pointBounds.pointCount).toBe(2);
    expect(r.pointBounds.min).toEqual([1, 2, 3]);
    expect(r.pointBounds.max).toEqual([4, 6, 3]);
    expect(r.pointBounds.minMm).toBeNull();
    expect(r.pointBounds.maxMm).toBeNull();
    expect(r.pointBounds.sizeMm).toBeNull();
  });

  it('parses a CARTESIAN_POINT wrapped across lines', () => {
    const wrapped = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
      'ENDSEC;',
      'DATA;',
      '#20 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );',
      "#30 = CARTESIAN_POINT('',",
      '(7.,8.,9.));',
      "#31 = CARTESIAN_POINT('',(1.,1.,1.));",
      'ENDSEC;',
      'END-ISO-10303-21;',
    ].join('\n');
    const r = parseStepMetadata(wrapped);
    expect(r.ok).toBe(true);
    expect(r.pointBounds.pointCount).toBe(2);
    expect(r.pointBounds.min).toEqual([1, 1, 1]);
    expect(r.pointBounds.max).toEqual([7, 8, 9]);
  });
});

// --- Fail-closed rejection ----------------------------------------------------

describe('parseStepMetadata rejection', () => {
  it('rejects non-STEP text with structured errors and empty metadata', () => {
    const r = parseStepMetadata('hello world\nthis is not a STEP file\n');
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('missing-step-header');
    for (const e of r.errors) {
      expect(typeof e.code).toBe('string');
      expect(e.message.length).toBeGreaterThan(0);
    }
    expect(r.schema).toBeNull();
    expect(r.productNames).toEqual([]);
    expect(r.lengthUnit).toEqual({ unit: 'unknown', toMm: null });
    expect(r.pointBounds.pointCount).toBe(0);
    expect(r.pointBounds.min).toBeNull();
    expect(r.entityCounts).toEqual({
      closedShell: 0,
      advancedFace: 0,
      manifoldSolidBrep: 0,
    });
  });

  it('rejects truncated STEP (no END-ISO-10303-21;) without partial metadata', () => {
    const truncated = STEP_AP242_MM.replace('END-ISO-10303-21;', '');
    const r = parseStepMetadata(truncated);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('truncated-step-file');
    expect(r.schema).toBeNull();
    expect(r.productNames).toEqual([]);
    expect(r.pointBounds.pointCount).toBe(0);
  });

  it('rejects a lone END marker as a missing header', () => {
    const r = parseStepMetadata('END-ISO-10303-21;');
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('missing-step-header');
  });

  it('rejects empty input', () => {
    const r = parseStepMetadata('   ');
    expect(r.ok).toBe(false);
    expect(r.errors[0].code).toBe('empty-input');
    expect(r.productNames).toEqual([]);
  });
});
