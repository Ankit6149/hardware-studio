import { describe, it, expect } from 'vitest';
import {
  boundingBoxOf,
  isFiniteBox,
  distanceMm,
  formatMm,
  type Box3Like,
  type Vec3Like,
} from '../viewer3d/geometry';

// ---------------------------------------------------------------------------
// boundingBoxOf
// Contract (geometry.ts): returns null for empty input, a length that is not
// a multiple of 3, or any non-finite coordinate. Never estimates.
// ---------------------------------------------------------------------------

describe('boundingBoxOf', () => {
  it('computes the axis-aligned box for multiple points', () => {
    const box = boundingBoxOf([0, 0, 0, 10, 20, 30, -5, 5, 15]);
    expect(box).toEqual({
      min: { x: -5, y: 0, z: 0 },
      max: { x: 10, y: 20, z: 30 },
    });
  });

  it('returns min/max per axis independently (extremes from different points)', () => {
    const box = boundingBoxOf([100, -1, 7, -100, 1, -7]);
    expect(box).toEqual({
      min: { x: -100, y: -1, z: -7 },
      max: { x: 100, y: 1, z: 7 },
    });
  });

  it('returns a degenerate box (min === max) for a single point', () => {
    const box = boundingBoxOf([3, 4, 5]);
    expect(box).toEqual({
      min: { x: 3, y: 4, z: 5 },
      max: { x: 3, y: 4, z: 5 },
    });
  });

  it('accepts a Float32Array', () => {
    const box = boundingBoxOf(new Float32Array([1, 2, 3, 4, 6, 8]));
    expect(box).toEqual({
      min: { x: 1, y: 2, z: 3 },
      max: { x: 4, y: 6, z: 8 },
    });
  });

  it('handles all-negative coordinates', () => {
    const box = boundingBoxOf([-10, -20, -30, -1, -2, -3]);
    expect(box).toEqual({
      min: { x: -10, y: -20, z: -30 },
      max: { x: -1, y: -2, z: -3 },
    });
  });

  it('handles fractional and zero coordinates exactly', () => {
    const box = boundingBoxOf([0, 0.5, -0.25, 1.5, 0, 2.75]);
    expect(box).toEqual({
      min: { x: 0, y: 0, z: -0.25 },
      max: { x: 1.5, y: 0.5, z: 2.75 },
    });
  });

  it('handles duplicate points', () => {
    const box = boundingBoxOf([2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect(box).toEqual({
      min: { x: 2, y: 2, z: 2 },
      max: { x: 2, y: 2, z: 2 },
    });
  });

  it('returns null for an empty array', () => {
    expect(boundingBoxOf([])).toBeNull();
  });

  it('returns null for an empty Float32Array', () => {
    expect(boundingBoxOf(new Float32Array(0))).toBeNull();
  });

  // Note: plain loop, not it.each — it.each would spread each row, so a row
  // like [1, 2] would arrive as two separate arguments, not one array.
  for (const positions of [
    [1],
    [1, 2],
    [1, 2, 3, 4],
    [1, 2, 3, 4, 5],
    [0, 0, 0, 1, 1, 1, 2],
  ]) {
    it(`returns null when length % 3 !== 0: [${positions.join(', ')}]`, () => {
      expect(positions.length % 3).not.toBe(0);
      expect(boundingBoxOf(positions)).toBeNull();
    });
  }

  it.each([
    ['NaN x', [NaN, 0, 0]],
    ['NaN y', [0, NaN, 0]],
    ['NaN z', [0, 0, NaN]],
    ['Infinity x', [Infinity, 0, 0]],
    ['Infinity y', [0, Infinity, 0]],
    ['Infinity z', [0, 0, Infinity]],
    ['-Infinity x', [-Infinity, 0, 0]],
    ['-Infinity y', [0, -Infinity, 0]],
    ['-Infinity z', [0, 0, -Infinity]],
  ])('returns null for non-finite coordinate (%s)', (_label, positions) => {
    expect(boundingBoxOf(positions)).toBeNull();
  });

  it('returns null when a later vertex is non-finite (no partial box)', () => {
    expect(boundingBoxOf([0, 0, 0, 1, 1, 1, 2, NaN, 2])).toBeNull();
    expect(boundingBoxOf([0, 0, 0, 1, 1, 1, Infinity, 2, 2])).toBeNull();
  });

  it('returns null for a Float32Array containing NaN', () => {
    expect(boundingBoxOf(new Float32Array([0, 0, 0, NaN, 1, 1]))).toBeNull();
  });

  it('returns null for null/undefined input (defensive guard beyond the TS type)', () => {
    expect(
      boundingBoxOf(null as unknown as readonly number[]),
    ).toBeNull();
    expect(
      boundingBoxOf(undefined as unknown as readonly number[]),
    ).toBeNull();
  });

  it('does not mutate the input array', () => {
    const positions = [5, 1, 9, -3, 7, 0];
    const copy = [...positions];
    boundingBoxOf(positions);
    expect(positions).toEqual(copy);
  });

  it('produces a box that satisfies isFiniteBox', () => {
    expect(isFiniteBox(boundingBoxOf([-1, 2, -3, 4, -5, 6]))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isFiniteBox
// Contract: true iff every bound is finite and min <= max per axis.
// ---------------------------------------------------------------------------

describe('isFiniteBox', () => {
  const valid: Box3Like = {
    min: { x: -10, y: 0, z: 5 },
    max: { x: 10, y: 20, z: 5 },
  };

  it('returns true for a well-formed box', () => {
    expect(isFiniteBox(valid)).toBe(true);
  });

  it('returns true for a degenerate box where min === max on every axis', () => {
    expect(
      isFiniteBox({ min: { x: 1, y: 2, z: 3 }, max: { x: 1, y: 2, z: 3 } }),
    ).toBe(true);
  });

  it('returns true for a box flat on one axis only', () => {
    expect(
      isFiniteBox({ min: { x: 0, y: 0, z: 4 }, max: { x: 9, y: 9, z: 4 } }),
    ).toBe(true);
  });

  it('returns true for the all-zero box', () => {
    expect(
      isFiniteBox({ min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } }),
    ).toBe(true);
  });

  it('returns false for null', () => {
    expect(isFiniteBox(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isFiniteBox(undefined)).toBe(false);
  });

  it.each(['x', 'y', 'z'] as const)(
    'returns false when min > max on the %s axis',
    (axis) => {
      const box: Box3Like = {
        min: { x: 0, y: 0, z: 0 },
        max: { x: 10, y: 10, z: 10 },
      };
      box.min[axis] = 11;
      expect(isFiniteBox(box)).toBe(false);
    },
  );

  it.each([
    ['min.x NaN', { min: { x: NaN, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } }],
    ['min.y NaN', { min: { x: 0, y: NaN, z: 0 }, max: { x: 1, y: 1, z: 1 } }],
    ['min.z NaN', { min: { x: 0, y: 0, z: NaN }, max: { x: 1, y: 1, z: 1 } }],
    ['max.x NaN', { min: { x: 0, y: 0, z: 0 }, max: { x: NaN, y: 1, z: 1 } }],
    ['max.y NaN', { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: NaN, z: 1 } }],
    ['max.z NaN', { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: NaN } }],
    [
      'min.x -Infinity',
      { min: { x: -Infinity, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
    ],
    [
      'max.x Infinity',
      { min: { x: 0, y: 0, z: 0 }, max: { x: Infinity, y: 1, z: 1 } },
    ],
    [
      'min.y Infinity',
      { min: { x: 0, y: Infinity, z: 0 }, max: { x: 1, y: 1, z: 1 } },
    ],
    [
      'max.z -Infinity',
      { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: -Infinity } },
    ],
  ] satisfies ReadonlyArray<readonly [string, Box3Like]>)(
    'returns false for non-finite bound (%s)',
    (_label, box) => {
      expect(isFiniteBox(box)).toBe(false);
    },
  );
});

// ---------------------------------------------------------------------------
// distanceMm
// Contract: Euclidean distance / unitsPerMm. Default unitsPerMm = 1.
// Throws RangeError on non-finite points or non-positive/non-finite scale.
// ---------------------------------------------------------------------------

describe('distanceMm', () => {
  const origin: Vec3Like = { x: 0, y: 0, z: 0 };

  it('computes the 3-4-5 triangle hypotenuse', () => {
    expect(distanceMm(origin, { x: 3, y: 4, z: 0 })).toBe(5);
  });

  it('computes a full 3D distance (2-3-6 -> 7)', () => {
    expect(distanceMm(origin, { x: 2, y: 3, z: 6 })).toBe(7);
  });

  it('computes axis-aligned distances', () => {
    expect(distanceMm(origin, { x: 10, y: 0, z: 0 })).toBe(10);
    expect(distanceMm(origin, { x: 0, y: -7, z: 0 })).toBe(7);
    expect(distanceMm(origin, { x: 0, y: 0, z: 2.5 })).toBe(2.5);
  });

  it('returns 0 for identical points', () => {
    expect(distanceMm({ x: 5, y: -5, z: 5 }, { x: 5, y: -5, z: 5 })).toBe(0);
  });

  it('is symmetric in its arguments', () => {
    const a: Vec3Like = { x: -1, y: 2, z: -3 };
    const b: Vec3Like = { x: 4, y: -2, z: 9 };
    expect(distanceMm(a, b)).toBe(distanceMm(b, a));
  });

  it('handles negative coordinates (delta is what matters)', () => {
    expect(distanceMm({ x: -1, y: -1, z: -1 }, { x: 2, y: 3, z: -1 })).toBe(5);
  });

  it('defaults to 1 scene unit = 1 mm (same as explicit 1)', () => {
    const b: Vec3Like = { x: 3, y: 4, z: 0 };
    expect(distanceMm(origin, b)).toBe(distanceMm(origin, b, 1));
  });

  it('scales metres to millimetres with unitsPerMm = 0.001', () => {
    // glTF scene units are metres: a 3-4-5 triangle at millimetre scale is
    // 0.003 / 0.004 / 0.005 in scene units -> 5 mm.
    expect(distanceMm(origin, { x: 0.003, y: 0.004, z: 0 }, 0.001)).toBeCloseTo(
      5,
      10,
    );
    // One full scene unit (1 m) is 1000 mm.
    expect(distanceMm(origin, { x: 1, y: 0, z: 0 }, 0.001)).toBe(1000);
  });

  it('divides by unitsPerMm for scales above and below 1', () => {
    const b: Vec3Like = { x: 3, y: 4, z: 0 }; // raw distance 5 scene units
    expect(distanceMm(origin, b, 2)).toBe(2.5);
    expect(distanceMm(origin, b, 0.5)).toBe(10);
    expect(distanceMm(origin, b, 5)).toBe(1);
  });

  it.each([
    ['a.x NaN', { x: NaN, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }],
    ['a.y NaN', { x: 0, y: NaN, z: 0 }, { x: 1, y: 1, z: 1 }],
    ['a.z NaN', { x: 0, y: 0, z: NaN }, { x: 1, y: 1, z: 1 }],
    ['b.x NaN', { x: 0, y: 0, z: 0 }, { x: NaN, y: 1, z: 1 }],
    ['b.y NaN', { x: 0, y: 0, z: 0 }, { x: 1, y: NaN, z: 1 }],
    ['b.z NaN', { x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: NaN }],
    ['a.x Infinity', { x: Infinity, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }],
    ['b.z -Infinity', { x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: -Infinity }],
  ] satisfies ReadonlyArray<readonly [string, Vec3Like, Vec3Like]>)(
    'throws RangeError for non-finite point (%s)',
    (_label, a, b) => {
      expect(() => distanceMm(a, b)).toThrow(RangeError);
      expect(() => distanceMm(a, b)).toThrow(
        'distanceMm: points must have finite coordinates',
      );
    },
  );

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['negative fraction', -0.001],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
  ])('throws RangeError for %s unitsPerMm', (_label, scale) => {
    expect(() => distanceMm(origin, { x: 1, y: 0, z: 0 }, scale)).toThrow(
      RangeError,
    );
    expect(() => distanceMm(origin, { x: 1, y: 0, z: 0 }, scale)).toThrow(
      'distanceMm: unitsPerMm must be a positive finite number',
    );
  });

  it('validates points before the scale (point error wins when both are bad)', () => {
    expect(() =>
      distanceMm({ x: NaN, y: 0, z: 0 }, origin, 0),
    ).toThrow('distanceMm: points must have finite coordinates');
  });
});

// ---------------------------------------------------------------------------
// formatMm
// Contract: "<value.toFixed(decimals)> mm", decimals default 2, valid range
// integer [0, 6]. -0 is normalised. Throws RangeError otherwise.
// ---------------------------------------------------------------------------

describe('formatMm', () => {
  it('formats with 2 decimals by default', () => {
    expect(formatMm(12.34)).toBe('12.34 mm');
    expect(formatMm(5)).toBe('5.00 mm');
    expect(formatMm(0)).toBe('0.00 mm');
  });

  it('rounds to the requested precision', () => {
    expect(formatMm(1.23456, 3)).toBe('1.235 mm');
    expect(formatMm(9.999, 2)).toBe('10.00 mm');
    expect(formatMm(2.4, 0)).toBe('2 mm');
  });

  it('supports the decimals bounds 0 and 6', () => {
    expect(formatMm(7, 0)).toBe('7 mm');
    expect(formatMm(7, 6)).toBe('7.000000 mm');
    expect(formatMm(1.5, 1)).toBe('1.5 mm');
  });

  it('normalises -0 so it never renders with a minus sign', () => {
    expect(formatMm(-0)).toBe('0.00 mm');
    expect(formatMm(-0, 0)).toBe('0 mm');
    expect(formatMm(-0, 6)).toBe('0.000000 mm');
  });

  it('formats negative values (sign is preserved, no throw)', () => {
    expect(formatMm(-5)).toBe('-5.00 mm');
    expect(formatMm(-12.345, 1)).toBe('-12.3 mm');
  });

  it('normalises a small negative that rounds to zero to "0.00 mm"', () => {
    expect(formatMm(-0.001)).toBe('0.00 mm');
    expect(formatMm(-0.004, 2)).toBe('0.00 mm');
  });

  it('formats large values without grouping separators', () => {
    expect(formatMm(1234567.891, 2)).toBe('1234567.89 mm');
  });

  it.each([
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
  ])('throws RangeError for non-finite value (%s)', (_label, value) => {
    expect(() => formatMm(value)).toThrow(RangeError);
    expect(() => formatMm(value)).toThrow(
      'formatMm: value must be a finite number',
    );
  });

  it.each([
    ['-1 (below range)', -1],
    ['7 (above range)', 7],
    ['100', 100],
    ['1.5 (non-integer)', 1.5],
    ['0.1 (non-integer)', 0.1],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
  ])('throws RangeError for invalid decimals %s', (_label, decimals) => {
    expect(() => formatMm(10, decimals)).toThrow(RangeError);
    expect(() => formatMm(10, decimals)).toThrow(
      'formatMm: decimals must be an integer in [0, 6]',
    );
  });

  it('accepts an integer-valued float as decimals (2.0)', () => {
    expect(formatMm(3.14159, 2.0)).toBe('3.14 mm');
  });

  it('validates the value before decimals (value error wins when both are bad)', () => {
    expect(() => formatMm(NaN, 99)).toThrow(
      'formatMm: value must be a finite number',
    );
  });

  it('round-trips a distanceMm result', () => {
    const mm = distanceMm({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 });
    expect(formatMm(mm)).toBe('5.00 mm');
  });
});
