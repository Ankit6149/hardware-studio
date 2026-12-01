import { boundingBoxOf } from './geometry';
import type { Box3Like } from './geometry';

/** Minimal shape of an occt-import-js mesh, narrowed from `unknown` at runtime. */
export interface ConvertedMesh {
  name: string;
  positions: Float32Array;
  normals: Float32Array | null;
  indices: Uint32Array;
  color: [number, number, number] | null;
}

export interface ConvertedStep {
  meshes: ConvertedMesh[];
  bounds: Box3Like | null;
  triangleCount: number;
}

function rec(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new TypeError(`STEP tessellation result: expected object for ${what}`);
  }
  return v as Record<string, unknown>;
}

function numArray(v: unknown, what: string): number[] {
  if (!Array.isArray(v)) throw new TypeError(`STEP tessellation result: ${what} is not an array`);
  for (const n of v) {
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      throw new TypeError(`STEP tessellation result: ${what} contains a non-finite value`);
    }
  }
  return v as number[];
}

function colorOf(v: unknown): [number, number, number] | null {
  if (v === undefined || v === null) return null;
  const arr = numArray(v, 'mesh color');
  if (arr.length < 3) throw new TypeError('STEP tessellation result: mesh color needs rgb');
  return [arr[0], arr[1], arr[2]];
}

/**
 * Validate and convert an occt-import-js ReadStepFile result into plain
 * typed arrays. Throws TypeError on any malformed, empty, or non-finite
 * geometry — a caller must never render a partial guess.
 */
export function convertOcctResult(result: unknown): ConvertedStep {
  const root = rec(result, 'result');
  if (root.success === false) {
    throw new TypeError('STEP tessellation failed inside OpenCascade (success=false)');
  }
  const rawMeshes = root.meshes;
  if (!Array.isArray(rawMeshes) || rawMeshes.length === 0) {
    throw new TypeError('STEP tessellation result contained no meshes');
  }

  const meshes: ConvertedMesh[] = rawMeshes.map((raw, i) => {
    const mesh = rec(raw, `meshes[${i}]`);
    const attrs = rec(mesh.attributes, `meshes[${i}].attributes`);
    const pos = rec(attrs.position, `meshes[${i}].attributes.position`);
    const positions = numArray(pos.array, `meshes[${i}] positions`);
    if (positions.length === 0 || positions.length % 3 !== 0) {
      throw new TypeError(`STEP tessellation result: meshes[${i}] positions are not xyz triplets`);
    }
    let normals: Float32Array | null = null;
    if (attrs.normal !== undefined && attrs.normal !== null) {
      const n = rec(attrs.normal, `meshes[${i}].attributes.normal`);
      const arr = numArray(n.array, `meshes[${i}] normals`);
      if (arr.length !== positions.length) {
        throw new TypeError(`STEP tessellation result: meshes[${i}] normal count does not match positions`);
      }
      normals = Float32Array.from(arr);
    }
    const idx = rec(mesh.index, `meshes[${i}].index`);
    const indices = numArray(idx.array, `meshes[${i}] indices`);
    if (indices.length === 0 || indices.length % 3 !== 0) {
      throw new TypeError(`STEP tessellation result: meshes[${i}] indices are not triangle triplets`);
    }
    const vertexCount = positions.length / 3;
    for (const ix of indices) {
      if (!Number.isInteger(ix) || ix < 0 || ix >= vertexCount) {
        throw new TypeError(`STEP tessellation result: meshes[${i}] has an out-of-range vertex index`);
      }
    }
    return {
      name: typeof mesh.name === 'string' && mesh.name !== '' ? mesh.name : `mesh-${i}`,
      positions: Float32Array.from(positions),
      normals,
      indices: Uint32Array.from(indices),
      color: colorOf(mesh.color),
    };
  });

  // Merge bounds across meshes.
  let bounds: Box3Like | null = null;
  let triangleCount = 0;
  for (const mesh of meshes) {
    triangleCount += mesh.indices.length / 3;
    const b = boundingBoxOf(mesh.positions);
    if (!b) throw new TypeError(`STEP tessellation result: mesh "${mesh.name}" has no finite bounds`);
    bounds =
      bounds === null
        ? b
        : {
            min: {
              x: Math.min(bounds.min.x, b.min.x),
              y: Math.min(bounds.min.y, b.min.y),
              z: Math.min(bounds.min.z, b.min.z),
            },
            max: {
              x: Math.max(bounds.max.x, b.max.x),
              y: Math.max(bounds.max.y, b.max.y),
              z: Math.max(bounds.max.z, b.max.z),
            },
          };
  }
  return { meshes, bounds, triangleCount };
}
