import { describe, it, expect } from 'vitest';
import { generatePanelDxf } from '../builder/enclosureDxf';
import { parseDxf, type DxfEntity } from '../import/dxf';

function byType(entities: DxfEntity[], type: DxfEntity['type'], layer?: string): DxfEntity[] {
  return entities.filter((e) => e.type === type && (layer === undefined || e.layer === layer));
}

describe('generatePanelDxf round-trip through parseDxf', () => {
  it('emits correctly paired group codes with $INSUNITS=4 (toMm = 1)', () => {
    const text = generatePanelDxf({ widthMm: 100, heightMm: 60 });
    const rawLines = text.replace(/\n$/, '').split('\n');
    expect(rawLines.length % 2).toBe(0);
    for (let i = 0; i < rawLines.length; i += 2) {
      expect(Number.isInteger(Number(rawLines[i])), `group code line ${i + 1}`).toBe(true);
    }
    const insunitsAt = rawLines.indexOf('$INSUNITS');
    expect(rawLines[insunitsAt + 1]).toBe('70');
    expect(rawLines[insunitsAt + 2]).toBe('4');

    const r = parseDxf(text);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units).toEqual({ insunits: 4, toMm: 1 });
  });

  it('plain panel is one closed OUTLINE LWPOLYLINE with exact sizeMm', () => {
    const r = parseDxf(generatePanelDxf({ widthMm: 100, heightMm: 60 }));
    expect(r.ok).toBe(true);
    expect(r.entities).toEqual([
      {
        type: 'LWPOLYLINE',
        layer: 'OUTLINE',
        points: [[0, 0], [100, 0], [100, 60], [0, 60]],
        vertices: [[0, 0], [100, 0], [100, 60], [0, 60]],
        closed: true,
      },
    ]);
    expect(r.bounds?.min).toEqual([0, 0]);
    expect(r.bounds?.max).toEqual([100, 60]);
    expect(r.bounds?.sizeMm).toEqual([100, 60]);
    expect(r.sizeMm).toEqual([100, 60]);
  });

  it('keeps fractional dimensions exact through the round-trip', () => {
    const r = parseDxf(generatePanelDxf({ widthMm: 87.5, heightMm: 42.25 }));
    expect(r.ok).toBe(true);
    expect(r.sizeMm).toEqual([87.5, 42.25]);
  });

  it('cutouts are closed CUTOUT polylines and holes are HOLES circles, counts exact', () => {
    const r = parseDxf(generatePanelDxf({
      widthMm: 120,
      heightMm: 80,
      usbCutouts: [
        { xMm: 10, yMm: 5, widthMm: 9, heightMm: 3.5 },
        { xMm: 90, yMm: 60, widthMm: 12, heightMm: 5 },
      ],
      screwHoles: [
        { xMm: 5, yMm: 5, diameterMm: 3 },
        { xMm: 115, yMm: 75, diameterMm: 5 },
      ],
    }));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units.toMm).toBe(1);
    expect(r.entities).toHaveLength(5);
    expect(byType(r.entities, 'LWPOLYLINE', 'OUTLINE')).toHaveLength(1);
    expect(byType(r.entities, 'LWPOLYLINE', 'CUTOUT')).toEqual([
      {
        type: 'LWPOLYLINE', layer: 'CUTOUT', closed: true,
        points: [[10, 5], [19, 5], [19, 8.5], [10, 8.5]],
        vertices: [[10, 5], [19, 5], [19, 8.5], [10, 8.5]],
      },
      {
        type: 'LWPOLYLINE', layer: 'CUTOUT', closed: true,
        points: [[90, 60], [102, 60], [102, 65], [90, 65]],
        vertices: [[90, 60], [102, 60], [102, 65], [90, 65]],
      },
    ]);
    expect(byType(r.entities, 'CIRCLE', 'HOLES')).toEqual([
      { type: 'CIRCLE', layer: 'HOLES', x: 5, y: 5, center: [5, 5], radius: 1.5 },
      { type: 'CIRCLE', layer: 'HOLES', x: 115, y: 75, center: [115, 75], radius: 2.5 },
    ]);
    // Interior features must not move the outline bounds.
    expect(r.bounds?.sizeMm).toEqual([120, 80]);
    expect(r.sizeMm).toEqual([120, 80]);
  });

  it('omitted optionals and explicit zero radius / empty arrays produce identical DXF', () => {
    const bare = generatePanelDxf({ widthMm: 50, heightMm: 30 });
    expect(generatePanelDxf({
      widthMm: 50, heightMm: 30, cornerRadiusMm: 0, usbCutouts: [], screwHoles: [],
    })).toBe(bare);
  });
});

describe('generatePanelDxf with cornerRadiusMm', () => {
  it('emits 4 LINE + 4 ARC outline and bounds stay exactly width x height', () => {
    const r = parseDxf(generatePanelDxf({ widthMm: 100, heightMm: 60, cornerRadiusMm: 10 }));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.units).toEqual({ insunits: 4, toMm: 1 });
    expect(r.entities).toHaveLength(8);
    expect(byType(r.entities, 'LWPOLYLINE')).toHaveLength(0);
    expect(byType(r.entities, 'LINE', 'OUTLINE')).toEqual([
      { type: 'LINE', layer: 'OUTLINE', x1: 10, y1: 0, x2: 90, y2: 0, start: [10, 0], end: [90, 0] },
      { type: 'LINE', layer: 'OUTLINE', x1: 100, y1: 10, x2: 100, y2: 50, start: [100, 10], end: [100, 50] },
      { type: 'LINE', layer: 'OUTLINE', x1: 90, y1: 60, x2: 10, y2: 60, start: [90, 60], end: [10, 60] },
      { type: 'LINE', layer: 'OUTLINE', x1: 0, y1: 50, x2: 0, y2: 10, start: [0, 50], end: [0, 10] },
    ]);
    expect(byType(r.entities, 'ARC', 'OUTLINE')).toEqual([
      { type: 'ARC', layer: 'OUTLINE', x: 90, y: 10, center: [90, 10], radius: 10, startAngle: 270, endAngle: 0 },
      { type: 'ARC', layer: 'OUTLINE', x: 90, y: 50, center: [90, 50], radius: 10, startAngle: 0, endAngle: 90 },
      { type: 'ARC', layer: 'OUTLINE', x: 10, y: 50, center: [10, 50], radius: 10, startAngle: 90, endAngle: 180 },
      { type: 'ARC', layer: 'OUTLINE', x: 10, y: 10, center: [10, 10], radius: 10, startAngle: 180, endAngle: 270 },
    ]);
    expect(r.bounds?.min).toEqual([0, 0]);
    expect(r.bounds?.max).toEqual([100, 60]);
    expect(r.bounds?.sizeMm).toEqual([100, 60]);
    expect(r.sizeMm).toEqual([100, 60]);
  });

  it('combines with cutouts/holes on their own layers, counts exact', () => {
    const r = parseDxf(generatePanelDxf({
      widthMm: 100,
      heightMm: 60,
      cornerRadiusMm: 8,
      usbCutouts: [{ xMm: 20, yMm: 25, widthMm: 9, heightMm: 3.5 }],
      screwHoles: [{ xMm: 50, yMm: 30, diameterMm: 4 }],
    }));
    expect(r.ok).toBe(true);
    expect(r.entities).toHaveLength(10);
    expect(byType(r.entities, 'LINE', 'OUTLINE')).toHaveLength(4);
    expect(byType(r.entities, 'ARC', 'OUTLINE')).toHaveLength(4);
    expect(byType(r.entities, 'LWPOLYLINE', 'CUTOUT')).toHaveLength(1);
    expect(byType(r.entities, 'CIRCLE', 'HOLES')).toHaveLength(1);
    expect(r.sizeMm).toEqual([100, 60]);
  });

  it('allows corner radius exactly min(width, height) / 2 with exact bounds', () => {
    const r = parseDxf(generatePanelDxf({ widthMm: 80, heightMm: 40, cornerRadiusMm: 20 }));
    expect(r.ok).toBe(true);
    expect(r.entities).toHaveLength(8);
    expect(r.sizeMm).toEqual([80, 40]);
  });

  it('allows cutouts flush with the edge and holes tangent to the edge', () => {
    const r = parseDxf(generatePanelDxf({
      widthMm: 100,
      heightMm: 60,
      usbCutouts: [{ xMm: 0, yMm: 55, widthMm: 100, heightMm: 5 }],
      screwHoles: [{ xMm: 2.5, yMm: 30, diameterMm: 5 }],
    }));
    expect(r.ok).toBe(true);
    expect(r.sizeMm).toEqual([100, 60]);
  });
});

describe('generatePanelDxf validation (fail-closed RangeError)', () => {
  const bad: [string, () => unknown][] = [
    ['zero width', () => generatePanelDxf({ widthMm: 0, heightMm: 60 })],
    ['negative width', () => generatePanelDxf({ widthMm: -10, heightMm: 60 })],
    ['NaN width', () => generatePanelDxf({ widthMm: Number.NaN, heightMm: 60 })],
    ['infinite width', () => generatePanelDxf({ widthMm: Infinity, heightMm: 60 })],
    ['zero height', () => generatePanelDxf({ widthMm: 100, heightMm: 0 })],
    ['negative height', () => generatePanelDxf({ widthMm: 100, heightMm: -1 })],
    ['NaN height', () => generatePanelDxf({ widthMm: 100, heightMm: Number.NaN })],
    ['non-numeric width', () => generatePanelDxf({ widthMm: '100' as never, heightMm: 60 })],

    ['cutout left of panel', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: -1, yMm: 10, widthMm: 9, heightMm: 3 }] })],
    ['cutout below panel', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: 10, yMm: -0.5, widthMm: 9, heightMm: 3 }] })],
    ['cutout past right edge', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: 95, yMm: 10, widthMm: 9, heightMm: 3 }] })],
    ['cutout past top edge', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: 10, yMm: 58, widthMm: 9, heightMm: 3 }] })],
    ['cutout zero width', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: 10, yMm: 10, widthMm: 0, heightMm: 3 }] })],
    ['cutout negative height', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: 10, yMm: 10, widthMm: 9, heightMm: -3 }] })],
    ['cutout NaN coordinate', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: Number.NaN, yMm: 10, widthMm: 9, heightMm: 3 }] })],
    ['cutout infinite size', () => generatePanelDxf({ widthMm: 100, heightMm: 60, usbCutouts: [{ xMm: 10, yMm: 10, widthMm: Infinity, heightMm: 3 }] })],

    ['hole crossing left edge', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 2, yMm: 30, diameterMm: 5 }] })],
    ['hole crossing bottom edge', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 1, diameterMm: 3 }] })],
    ['hole crossing right edge', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 99, yMm: 30, diameterMm: 3 }] })],
    ['hole crossing top edge', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 59, diameterMm: 3 }] })],
    ['hole centre outside panel', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 120, yMm: 30, diameterMm: 3 }] })],
    ['hole diameter wider than panel', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 30, diameterMm: 101 }] })],
    ['hole diameter taller than panel', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 30, diameterMm: 61 }] })],
    ['hole zero diameter', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 30, diameterMm: 0 }] })],
    ['hole negative diameter', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 30, diameterMm: -3 }] })],
    ['hole NaN centre', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: Number.NaN, diameterMm: 3 }] })],
    ['hole infinite diameter', () => generatePanelDxf({ widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 30, diameterMm: Infinity }] })],

    ['corner radius above min(w,h)/2', () => generatePanelDxf({ widthMm: 100, heightMm: 60, cornerRadiusMm: 31 })],
    ['corner radius above min(w,h)/2 (width is min)', () => generatePanelDxf({ widthMm: 40, heightMm: 90, cornerRadiusMm: 20.5 })],
    ['negative corner radius', () => generatePanelDxf({ widthMm: 100, heightMm: 60, cornerRadiusMm: -1 })],
    ['NaN corner radius', () => generatePanelDxf({ widthMm: 100, heightMm: 60, cornerRadiusMm: Number.NaN })],
    ['infinite corner radius', () => generatePanelDxf({ widthMm: 100, heightMm: 60, cornerRadiusMm: Infinity })],
  ];

  it.each(bad)('throws RangeError: %s', (_label, run) => {
    expect(run).toThrow(RangeError);
  });

  it('names the offending field in the RangeError message', () => {
    expect(() => generatePanelDxf({ widthMm: -1, heightMm: 60 })).toThrowError(/widthMm/);
    expect(() => generatePanelDxf({
      widthMm: 100, heightMm: 60, screwHoles: [{ xMm: 50, yMm: 30, diameterMm: 61 }],
    })).toThrowError(/diameterMm/);
    expect(() => generatePanelDxf({
      widthMm: 100, heightMm: 60, cornerRadiusMm: 31,
    })).toThrowError(/cornerRadiusMm/);
  });
});
