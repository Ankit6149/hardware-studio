import { CanonicalJsonError, CryptoUnavailableError } from './errors';

/**
 * Canonical JSON: stable, key-sorted stringify.
 *
 * Rules (deterministic for equal content regardless of key insertion order):
 * - Object keys sorted lexicographically; `undefined` values omitted.
 * - Array order preserved (arrays are ordered data).
 * - Numbers must be finite; NaN/Infinity throw instead of silently
 *   becoming `null` (which would corrupt a content hash).
 * - Only JSON-shaped plain data is accepted. Dates, class instances,
 *   functions, symbols, bigints and `undefined` array elements throw a
 *   CanonicalJsonError rather than being coerced into invented data.
 */
export function canonicalJson(value: unknown): string {
  return stringifyCanonical(value, '$');
}

function stringifyCanonical(value: unknown, path: string): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new CanonicalJsonError(`Non-finite number at ${path} cannot be canonicalized`);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((entry, index) => {
      if (entry === undefined) {
        throw new CanonicalJsonError(`Undefined array element at ${path}[${index}] cannot be canonicalized`);
      }
      return stringifyCanonical(entry, `${path}[${index}]`);
    });
    return `[${parts.join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new CanonicalJsonError(
        `Non-plain object at ${path} cannot be canonicalized; pass plain JSON-shaped data`,
      );
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    const parts = keys.map(
      (key) => `${JSON.stringify(key)}:${stringifyCanonical(record[key], `${path}.${key}`)}`,
    );
    return `{${parts.join(',')}}`;
  }
  throw new CanonicalJsonError(`Value of type "${typeof value}" at ${path} cannot be canonicalized`);
}

/**
 * Real SHA-256 via WebCrypto `subtle.digest`, returned as lowercase hex.
 * Throws CryptoUnavailableError if subtle crypto is missing — a hash is
 * never faked or approximated.
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new CryptoUnavailableError();
  }
  const bytes: Uint8Array = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** True iff the string is exactly a lowercase/uppercase 64-char hex SHA-256. */
export function isSha256Hex(value: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(value);
}
