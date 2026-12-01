import { describe, it, expect } from 'vitest';
import { parseDxf } from '../import/dxf';

/** Join alternating group-code/value lines into ASCII DXF text. */
function dxf(...pairs: (string | number)[]): string {
  return pairs.map(String).join('\n') + '\n';
}

function withEntities(insunits: number | null, entityPairs: (string | number)[]): string {
  const header: (string | number)[] =
    insunits === null
      ? []
      : [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, insunits, 0, 'ENDSEC'];
  return dxf(...header, 0, 'SECTION', 2, 'ENTITIES', ...entityPairs, 0, 'ENDSEC', 0, 'EOF');
}

// LINE (0,0)-(10,5), CIRCLE centre (20,10) r=5, closed triangle
// (30,0)-(40,0)-(40,20). Overall bounds: min (0,0), max (40,20).
const SIMPLE_ENTITIES: (string | number)[] = [
  0, 'LINE', 8, 'OUTLINE', 10, 0, 20, 0, 11, 10, 21, 5,
  0, 'CIRCLE', 8, 'HOLES', 10, 20, 20, 10, 40, 5,
  0, 'LWPOLYLINE', 8, 'OUTLINE', 90, 3, 70, 1,
  10, 30, 20, 0,
  10, 40, 20, 0,
  10, 40, 20, 20,
];

describe('parseDxf', () => {
  it('parses line + circle + closed polyline with exact bounds (mm)', () => {
    const r = parseDxf(withEntities(4, SIMPLE_ENTITIES));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units).toEqual({ insunits: 4, toMm: 1 });
    expect(r.entities).toEqual([
      { type: 'LINE', layer: 'OUTLINE', x1: 0, y1: 0, x2: 10, y2: 5, start: [0, 0], end: [10, 5] },
      { type: 'CIRCLE', layer: 'HOLES', x: 20, y: 10, center: [20, 10], radius: 5 },
      {
        type: 'LWPOLYLINE',
        layer: 'OUTLINE',
        points: [[30, 0], [40, 0], [40, 20]],
        vertices: [[30, 0], [40, 0], [40, 20]],
        closed: true,
      },
    ]);
    expect(r.bounds).toEqual({
      minX: 0, minY: 0, maxX: 40, maxY: 20,
      min: [0, 0], max: [40, 20], size: [40, 20],
      minMm: [0, 0], maxMm: [40, 20], sizeMm: [40, 20],
    });
    expect(r.sizeMm).toEqual([40, 20]);
  });

  it('converts inches to mm when $INSUNITS=1', () => {
    const r = parseDxf(withEntities(1, [0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 2, 21, 1]));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units).toEqual({ insunits: 1, toMm: 25.4 });
    // Bounds stay in file units; sizeMm carries the conversion.
    expect(r.bounds?.size).toEqual([2, 1]);
    expect(r.bounds?.sizeMm).toEqual([50.8, 25.4]);
    expect(r.sizeMm).toEqual([50.8, 25.4]);
  });

  it('reports toMm null for unitless $INSUNITS=0 and never guesses mm', () => {
    const r = parseDxf(withEntities(0, SIMPLE_ENTITIES));
    expect(r.ok).toBe(true);
    expect(r.units).toEqual({ insunits: 0, toMm: null });
    expect(r.bounds?.size).toEqual([40, 20]);
    expect(r.bounds?.sizeMm).toBeNull();
    expect(r.sizeMm).toBeNull();
  });

  it('reports units null when $INSUNITS is absent', () => {
    const r = parseDxf(withEntities(null, SIMPLE_ENTITIES));
    expect(r.ok).toBe(true);
    expect(r.units).toEqual({ insunits: null, toMm: null });
    expect(r.bounds?.size).toEqual([40, 20]);
    expect(r.sizeMm).toBeNull();
  });

  it('parses ARC and includes swept cardinal extremes in bounds', () => {
    // Half circle centre (0,0) r=10 from 0 to 180 degrees: endpoints
    // have y=0, but the swept top (90 degrees) reaches y=10.
    const r = parseDxf(withEntities(4, [
      0, 'ARC', 8, 'CURVES', 10, 0, 20, 0, 40, 10, 50, 0, 51, 180,
    ]));
    expect(r.errors).toEqual([]);
    expect(r.entities).toEqual([
      { type: 'ARC', layer: 'CURVES', x: 0, y: 0, center: [0, 0], radius: 10, startAngle: 0, endAngle: 180 },
    ]);
    expect(r.bounds?.min).toEqual([-10, 0]);
    expect(r.bounds?.max).toEqual([10, 10]);
    expect(r.bounds?.size).toEqual([20, 10]);
  });

  it('treats LWPOLYLINE without the closed bit as open and defaults layer to 0', () => {
    const r = parseDxf(withEntities(4, [
      0, 'LWPOLYLINE', 70, 0, 10, 1, 20, 2, 10, 3, 20, 4,
    ]));
    expect(r.ok).toBe(true);
    expect(r.entities).toEqual([
      { type: 'LWPOLYLINE', layer: '0', points: [[1, 2], [3, 4]], vertices: [[1, 2], [3, 4]], closed: false },
    ]);
  });

  it('fails closed when there is no ENTITIES section', () => {
    const r = parseDxf(dxf(0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC', 0, 'EOF'));
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('missing-entities-section');
    expect(r.entities).toEqual([]);
    expect(r.bounds).toBeNull();
    expect(r.sizeMm).toBeNull();
    expect(r.units).toEqual({ insunits: 4, toMm: 1 });
  });

  it('fails closed on an odd number of group lines', () => {
    const text = withEntities(4, SIMPLE_ENTITIES) + '999\n'; // dangling code, no value
    const r = parseDxf(text);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('odd-group-lines');
  });

  it('fails closed on a NaN coordinate', () => {
    const r = parseDxf(withEntities(4, [
      0, 'LINE', 8, '0', 10, 'abc', 20, 0, 11, 10, 21, 5,
      0, 'CIRCLE', 8, '0', 10, 20, 20, 10, 40, 5,
    ]));
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('invalid-entity');
    // The valid circle is still reported for inspection.
    expect(r.entities).toHaveLength(1);
    expect(r.entities[0].type).toBe('CIRCLE');
    expect(r.bounds?.size).toEqual([10, 10]);
  });

  it('fails closed on empty and binary input', () => {
    const empty = parseDxf('');
    expect(empty.ok).toBe(false);
    expect(empty.errors.map((e) => e.code)).toContain('empty-input');
    expect(empty.units).toEqual({ insunits: null, toMm: null });

    const binary = parseDxf('AutoCAD Binary DXF\r\n\x1a\x00garbage');
    expect(binary.ok).toBe(false);
    expect(binary.errors.map((e) => e.code)).toContain('binary-dxf-unsupported');
  });
});
