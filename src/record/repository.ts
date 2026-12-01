import { deserializeRecord, serializeRecord } from './serialize';
import type { RecordBundle } from './types';

/**
 * Durable storage for the versioned-record bundle.
 *
 * Precision rules:
 * - saveBundle serializes (and therefore validates) BEFORE writing, so an
 *   invalid bundle throws RecordValidationError and storage is never left
 *   holding a partial or invalid document.
 * - loadBundle returns null ONLY when nothing is stored. Corrupt or invalid
 *   stored data propagates RecordValidationError from deserializeRecord; it
 *   never silently substitutes an empty bundle (which would hide data loss).
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const RECORD_KEY = 'hs-record-bundle-v1';

/** In-memory StorageLike backed by a Map (tests, SSR, no localStorage). */
export class MapStorage implements StorageLike {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

export function emptyBundle(product: { id: string; name: string; createdAt: string }): RecordBundle {
  return {
    version: 1,
    product: { id: product.id, name: product.name, createdAt: product.createdAt },
    items: [],
    files: [],
    revisions: [],
    changes: [],
    builds: [],
    units: [],
    procedures: [],
    testRuns: [],
  };
}

/** Validates + serializes first; throws on invalid and writes nothing. */
export function saveBundle(storage: StorageLike, bundle: RecordBundle): void {
  const json = serializeRecord(bundle);
  storage.setItem(RECORD_KEY, json);
}

/** Null when absent; RecordValidationError propagates on corrupt data. */
export function loadBundle(storage: StorageLike): RecordBundle | null {
  const raw = storage.getItem(RECORD_KEY);
  if (raw === null) return null;
  return deserializeRecord(raw);
}

export function clearBundle(storage: StorageLike): void {
  storage.removeItem(RECORD_KEY);
}
