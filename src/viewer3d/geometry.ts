/**
 * Pure geometry helpers for the 3D viewer. No three.js dependency, so these
 * run (and are tested) in plain Node.
 *
 * Units contract: positions arrive in the model's scene units. Converting to
 * millimetres needs `unitsPerMm` — how many scene units make one millimetre
 * (e.g. a standard glTF file is in metres, so unitsPerMm = 0.001). These
 * helpers never guess that value; callers must pass it explicitly or accept
 * the documented default of 1 (1 scene unit = 1 mm).
 */

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface Box3Like {
  min: Vec3Like;
  max: Vec3Like;
}

function isFiniteNumber(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Axis-aligned bounding box of a flat xyz position array.
 * Returns null for empty input, a length that is not a multiple of 3, or any
 * non-finite coordinate — unsupported input is reported, never estimated.
 */
export function boundingBoxOf(
  positions: Float32Array | readonly number[],
): Box3Like | null {
  if (!positions || positions.length === 0 || positions.length % 3 !== 0) {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
      return null;
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}

/** True when every box bound is a finite number and min <= max per axis. */
export function isFiniteBox(box: Box3Like | null | undefined): box is Box3Like {
  if (!box) return false;
  const { min, max } = box;
  return (
    isFiniteNumber(min.x) &&
    isFiniteNumber(min.y) &&
    isFiniteNumber(min.z) &&
    isFiniteNumber(max.x) &&
    isFiniteNumber(max.y) &&
    isFiniteNumber(max.z) &&
    min.x <= max.x &&
    min.y <= max.y &&
    min.z <= max.z
  );
}

/**
 * Euclidean distance between two points, in millimetres.
 * @param unitsPerMm scene units per millimetre (default 1: scene unit = 1 mm).
 * @throws RangeError on non-finite points or a non-positive/non-finite scale.
 */
export function distanceMm(a: Vec3Like, b: Vec3Like, unitsPerMm = 1): number {
  if (
    !isFiniteNumber(a.x) || !isFiniteNumber(a.y) || !isFiniteNumber(a.z) ||
    !isFiniteNumber(b.x) || !isFiniteNumber(b.y) || !isFiniteNumber(b.z)
  ) {
    throw new RangeError('distanceMm: points must have finite coordinates');
  }
  if (!isFiniteNumber(unitsPerMm) || unitsPerMm <= 0) {
    throw new RangeError('distanceMm: unitsPerMm must be a positive finite number');
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return Math.hypot(dx, dy, dz) / unitsPerMm;
}

/**
 * Format a millimetre value for display, e.g. `12.34 mm`.
 * @throws RangeError on a non-finite value or invalid decimal count.
 */
export function formatMm(mm: number, decimals = 2): string {
  if (!isFiniteNumber(mm)) {
    throw new RangeError('formatMm: value must be a finite number');
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) {
    throw new RangeError('formatMm: decimals must be an integer in [0, 6]');
  }
  // Normalise any value that rounds to zero (incl. tiny negatives) so it
  // never renders as "-0.00 mm".
  const rounded = Number(mm.toFixed(decimals));
  return `${rounded.toFixed(decimals)} mm`;
}
