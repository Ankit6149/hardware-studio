import { describe, expect, it } from 'vitest';
import { convertOcctResult } from '../viewer3d/stepTessellate';

const cube = {
  success: true,
  meshes: [
    {
      name: 'cube',
      color: [0.5, 0.25, 1],
      attributes: {
        position: {
          array: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10],
        },
        normal: { array: new Array(24).fill(0) },
      },
      index: { array: [0, 1, 2, 0, 2, 3] },
    },
  ],
};

describe('convertOcctResult', () => {
  it('converts a cube mesh with exact bounds and color', () => {
    const out = convertOcctResult(cube);
    expect(out.meshes).toHaveLength(1);
    expect(out.meshes[0].color).toEqual([0.5, 0.25, 1]);
    expect(out.bounds?.min).toEqual({ x: 0, y: 0, z: 0 });
    expect(out.bounds?.max).toEqual({ x: 10, y: 10, z: 10 });
    expect(out.triangleCount).toBe(2);
  });

  it('throws on success=false, empty meshes, and out-of-range indices', () => {
    expect(() => convertOcctResult({ success: false, meshes: [] })).toThrow(TypeError);
    expect(() => convertOcctResult({ success: true, meshes: [] })).toThrow(TypeError);
    expect(() =>
      convertOcctResult({
        success: true,
        meshes: [{ attributes: { position: { array: [0, 0, 0] } }, index: { array: [0, 1, 2] } }],
      }),
    ).toThrow(TypeError);
    expect(() => convertOcctResult(null)).toThrow(TypeError);
  });

  it('throws on non-finite coordinates instead of returning partial geometry', () => {
    expect(() =>
      convertOcctResult({
        success: true,
        meshes: [
          {
            attributes: { position: { array: [0, 0, Number.NaN, 1, 0, 0, 0, 1, 0] } },
            index: { array: [0, 1, 2] },
          },
        ],
      }),
    ).toThrow(TypeError);
  });
});
