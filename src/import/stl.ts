import type { ImportIssue } from './types';

export interface StlBounds {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export interface StlResult {
  ok: boolean;
  errors: ImportIssue[];
  format: 'binary' | 'ascii' | null;
  triangleCount: number;
  /** Non-indexed triangle soup in file units (STL carries no unit). */
  positions: Float32Array;
  bounds: StlBounds | null;
  /** STL is unitless — always reported, never assumed to be mm. */
  unit: 'file-units';
  solidName: string | null;
}

function fail(msg: string, format: StlResult['format'] = null): StlResult {
  return {
    ok: false,
    errors: [{ severity: 'error', code: 'stl-parse', message: msg }],
    format,
    triangleCount: 0,
    positions: new Float32Array(0),
    bounds: null,
    unit: 'file-units',
    solidName: null,
  };
}

function boundsOf(pos: Float32Array): StlBounds | null {
  if (pos.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let a = 0 as 0 | 1 | 2; a < 3; a = (a + 1) as 0 | 1 | 2) {
      const v = pos[i + a];
      if (!Number.isFinite(v)) return null;
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

/** Parse binary or ASCII STL. Detection by exact binary size first (classic trap). */
export function parseStl(bytes: Uint8Array): StlResult {
  if (bytes.length < 84) {
    // Could still be a tiny ASCII file; fall through to ASCII only if it starts with solid.
    const head = new TextDecoder().decode(bytes.slice(0, Math.min(5, bytes.length)));
    if (!head.startsWith('solid')) return fail('File too small to be an STL');
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    if (count > 0 && 84 + count * 50 === bytes.byteLength) {
      const positions = new Float32Array(count * 9);
      let o = 84;
      let p = 0;
      for (let t = 0; t < count; t += 1) {
        o += 12; // normal
        for (let v = 0; v < 9; v += 1) { positions[p] = view.getFloat32(o, true); p += 1; o += 4; }
        o += 2; // attribute byte count
      }
      const bounds = boundsOf(positions);
      if (!bounds) return fail('Binary STL contains non-finite coordinates', 'binary');
      return {
        ok: true, errors: [], format: 'binary', triangleCount: count,
        positions, bounds, unit: 'file-units', solidName: null,
      };
    }
    if (count > 0 && 84 + count * 50 > bytes.byteLength) {
      // Header claims more triangles than bytes present: truncated binary.
      const head = new TextDecoder().decode(bytes.slice(0, 5));
      if (!head.startsWith('solid')) return fail('Binary STL is truncated', 'binary');
    }
  }

  const text = new TextDecoder().decode(bytes);
  const trimmed = text.trim();
  if (!trimmed.startsWith('solid')) return fail('Not an STL file (no binary size match, no solid header)');
  if (!/endsolid/.test(trimmed)) return fail('ASCII STL missing endsolid', 'ascii');
  const nameMatch = /^solid\s+([^\r\n]*)/.exec(trimmed);
  const verts: number[] = [];
  const vertexRe = /^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = vertexRe.exec(trimmed)) !== null) {
    for (let k = 1; k <= 3; k += 1) {
      const v = Number(m[k]);
      if (!Number.isFinite(v)) return fail(`ASCII STL has a non-numeric vertex coordinate: ${m[k]}`, 'ascii');
      verts.push(v);
    }
  }
  if (verts.length === 0 || verts.length % 9 !== 0) {
    return fail('ASCII STL has no complete triangles', 'ascii');
  }
  const positions = Float32Array.from(verts);
  const bounds = boundsOf(positions);
  if (!bounds) return fail('ASCII STL contains non-finite coordinates', 'ascii');
  return {
    ok: true, errors: [], format: 'ascii', triangleCount: verts.length / 9,
    positions, bounds, unit: 'file-units', solidName: nameMatch?.[1]?.trim() || null,
  };
}
