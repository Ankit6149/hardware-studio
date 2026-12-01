import { describe, it, expect } from 'vitest';
import { parseGerber } from '../viewer2d/gerber';

// FSLAX46Y46: 4 integer + 6 decimal digits, leading zeros omitted.
// Full-width encodings used below (10 digits):
//   0 -> 0000000000, 100 -> 0100000000, 50 -> 0050000000,
//   10.5 -> 0010500000, 20.25 -> 0020250000
const BOARD_MM = [
  '%FSLAX46Y46*%',
  '%MOMM*%',
  '%ADD10C,0.5*%',
  '%ADD11R,1.0X2.0*%',
  'G04 small board outline plus one flash*',
  'G01*',
  'D10*',
  'X0Y0D02*',
  'X0100000000Y0D01*',
  'X0100000000Y0050000000D01*',
  'X0Y0050000000D01*',
  'X0Y0D01*',
  'D11*',
  'X0010500000Y0020250000D03*',
  'M02*',
].join('\n');

describe('parseGerber', () => {
  it('parses a small mm board outline and flash with exact coordinates', () => {
    const r = parseGerber(BOARD_MM);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units).toBe('mm');
    expect(r.format).toEqual({ xInt: 4, xDec: 6, yInt: 4, yDec: 6 });
    expect(r.apertures).toEqual({
      10: { shape: 'C', params: [0.5] },
      11: { shape: 'R', params: [1, 2] },
    });
    expect(r.draws).toEqual([
      { x1: 0, y1: 0, x2: 100, y2: 0, aperture: 10 },
      { x1: 100, y1: 0, x2: 100, y2: 50, aperture: 10 },
      { x1: 100, y1: 50, x2: 0, y2: 50, aperture: 10 },
      { x1: 0, y1: 50, x2: 0, y2: 0, aperture: 10 },
    ]);
    expect(r.flashes).toEqual([{ x: 10.5, y: 20.25, aperture: 11 }]);
    expect(r.bounds).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 50 });
  });

  it('converts inch coordinates to exact mm', () => {
    // FSLAX25Y25: 2 integer + 5 decimal digits.
    // 1.0 in -> 0100000, 0.5 in -> 0050000
    const text = [
      '%FSLAX25Y25*%',
      '%MOIN*%',
      '%ADD10C,0.01*%',
      'G01*',
      'D10*',
      'X0Y0D02*',
      'X0100000Y0050000D01*',
      'M02*',
    ].join('\n');
    const r = parseGerber(text);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units).toBe('in');
    expect(r.format).toEqual({ xInt: 2, xDec: 5, yInt: 2, yDec: 5 });
    expect(r.draws).toHaveLength(1);
    expect(r.draws[0].x2).toBe(25.4);
    expect(r.draws[0].y2).toBe(12.7);
    expect(r.draws[0]).toEqual({ x1: 0, y1: 0, x2: 25.4, y2: 12.7, aperture: 10 });
    expect(r.bounds).toEqual({ minX: 0, minY: 0, maxX: 25.4, maxY: 12.7 });
  });

  it('decodes leading-zero-omitted coordinates by left-padding', () => {
    // X46/Y46: 1.5 -> full 0001500000, leading zeros omitted -> "1500000".
    //          2.5 -> full 0002500000, leading zeros omitted -> "2500000".
    const text = [
      '%FSLAX46Y46*%',
      '%MOMM*%',
      '%ADD10C,0.5*%',
      'D10*',
      'X0Y0D02*',
      'X1500000Y2500000D01*',
      'M02*',
    ].join('\n');
    const r = parseGerber(text);
    expect(r.ok).toBe(true);
    expect(r.draws).toEqual([{ x1: 0, y1: 0, x2: 1.5, y2: 2.5, aperture: 10 }]);
    expect(r.draws[0].x2).toBe(1.5);
    expect(r.draws[0].y2).toBe(2.5);
  });

  it('decodes trailing-zero-omitted coordinates by right-padding', () => {
    // FSTAX46Y46: 1.5 -> full 0001500000, trailing zeros omitted -> "00015".
    //             2.5 -> full 0002500000, trailing zeros omitted -> "00025".
    const text = [
      '%FSTAX46Y46*%',
      '%MOMM*%',
      '%ADD10C,0.5*%',
      'D10*',
      'X0Y0D02*',
      'X00015Y00025D01*',
      'M02*',
    ].join('\n');
    const r = parseGerber(text);
    expect(r.ok).toBe(true);
    expect(r.draws).toEqual([{ x1: 0, y1: 0, x2: 1.5, y2: 2.5, aperture: 10 }]);
  });

  it('keeps the previous value for an omitted modal axis', () => {
    // 10 -> 0010000000, 20 -> 0020000000, 30 -> 0030000000
    const text = [
      '%FSLAX46Y46*%',
      '%MOMM*%',
      '%ADD10C,0.5*%',
      'G1*',
      'D10*',
      'X0010000000Y0010000000D02*',
      'X0020000000D01*', // Y omitted: stays 10
      'Y0030000000D01*', // X omitted: stays 20
      'M02*',
    ].join('\n');
    const r = parseGerber(text);
    expect(r.ok).toBe(true);
    expect(r.draws).toEqual([
      { x1: 10, y1: 10, x2: 20, y2: 10, aperture: 10 },
      { x1: 20, y1: 10, x2: 20, y2: 30, aperture: 10 },
    ]);
    expect(r.bounds).toEqual({ minX: 10, minY: 10, maxX: 20, maxY: 30 });
  });

  it('fails when M02 is missing', () => {
    const text = BOARD_MM.replace('\nM02*', '');
    const r = parseGerber(text);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('missing-m02');
    // Geometry is still reported for inspection despite the failure.
    expect(r.draws).toHaveLength(4);
  });

  it('fails on arcs with unsupported-arc but continues parsing later lines', () => {
    // 10 -> 0010000000, 20 -> 0020000000, I offset 5 -> 0005000000
    const text = [
      '%FSLAX46Y46*%',
      '%MOMM*%',
      '%ADD10C,0.5*%',
      'D10*',
      'X0Y0D02*',
      'G02X0010000000Y0I0005000000J0D01*',
      'G01X0020000000Y0D01*',
      'M02*',
    ].join('\n');
    const r = parseGerber(text);
    expect(r.ok).toBe(false);
    const arcErrors = r.errors.filter((e) => e.code === 'unsupported-arc');
    expect(arcErrors).toHaveLength(1);
    expect(arcErrors[0].line).toBe(6);
    // The arc itself yields no draw; the following linear draw starts from
    // the arc endpoint (10, 0) and is parsed normally.
    expect(r.draws).toEqual([{ x1: 10, y1: 0, x2: 20, y2: 0, aperture: 10 }]);
  });

  it('fails closed on an unknown extended command', () => {
    const text = BOARD_MM.replace('%MOMM*%', '%MOMM*%\n%LPD*%');
    const r = parseGerber(text);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('unsupported-command');
  });

  it('fails on garbage input with no geometry', () => {
    const r = parseGerber('this is not a gerber file at all!!!');
    expect(r.ok).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.errors.map((e) => e.code)).toContain('missing-m02');
    expect(r.units).toBeNull();
    expect(r.format).toBeNull();
    expect(r.apertures).toEqual({});
    expect(r.draws).toEqual([]);
    expect(r.flashes).toEqual([]);
    expect(r.bounds).toBeNull();
  });

  it('fails on empty input', () => {
    const r = parseGerber('');
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('missing-m02');
    expect(r.bounds).toBeNull();
  });
});
