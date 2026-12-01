import { describe, expect, it } from 'vitest';
import { isSha256Hex } from '../record/canonical';
import { loadBundle, RECORD_KEY } from '../record/repository';
import { isFrozenRevision } from '../record/revision';
import type { DesignFileRef, Revision } from '../record/types';
import { createRecordStore, MapStorage, useRecordStore } from '../store/recordStore';
import type { StorageLike } from '../store/recordStore';

const HASH_A = 'a'.repeat(64);
const FW_HASH = '0123456789abcdef'.repeat(4);

function fileRef(overrides: Partial<DesignFileRef> = {}): DesignFileRef {
  return {
    id: 'file-1',
    name: 'gerbers.zip',
    kind: 'gerber-zip',
    sha256: HASH_A,
    sizeBytes: 1234,
    ...overrides,
  };
}

function draftRevision(overrides: Partial<Revision> = {}): Revision {
  return {
    id: 'rev-1',
    productId: 'current-project',
    name: 'Rev A',
    fileIds: ['file-1'],
    bom: [{ refdes: 'R1', mpn: 'RC0402FR-0710KL', quantity: 1, value: '10k' }],
    hash: '',
    ...overrides,
  };
}

class FlakyStorage implements StorageLike {
  failWrites = false;
  private readonly inner = new MapStorage();

  getItem(key: string): string | null {
    return this.inner.getItem(key);
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('storage full');
    this.inner.setItem(key, value);
  }

  removeItem(key: string): void {
    this.inner.removeItem(key);
  }
}

describe('recordStore init', () => {
  it('creates and immediately persists an empty bundle for current-project', () => {
    const storage = new MapStorage();
    const store = createRecordStore();
    store.getState().init(storage);

    const state = store.getState();
    expect(state.loaded).toBe(true);
    expect(state.loadError).toBeNull();
    expect(state.bundle?.product.id).toBe('current-project');
    expect(state.bundle?.product.name).toBe('Hardware Project');
    expect(state.bundle?.version).toBe(1);
    expect(state.bundle?.revisions).toEqual([]);

    expect(storage.getItem(RECORD_KEY)).not.toBeNull();
    expect(loadBundle(storage)).toEqual(state.bundle);
  });

  it('loads an existing bundle instead of overwriting it', () => {
    const storage = new MapStorage();
    const first = createRecordStore();
    first.getState().init(storage);
    first.getState().addFiles([fileRef()]);
    const createdAt = first.getState().bundle?.product.createdAt;

    const second = createRecordStore();
    second.getState().init(storage);
    expect(second.getState().bundle?.files).toHaveLength(1);
    expect(second.getState().bundle?.product.createdAt).toBe(createdAt);
  });

  it('surfaces corrupt stored data via loadError instead of an empty bundle', () => {
    const storage = new MapStorage();
    storage.setItem(RECORD_KEY, '{corrupt');
    const store = createRecordStore();
    store.getState().init(storage);
    expect(store.getState().bundle).toBeNull();
    expect(store.getState().loadError).not.toBeNull();
  });

  it('the shared useRecordStore initializes against MapStorage', () => {
    useRecordStore.setState({ bundle: null, loaded: false, loadError: null });
    const storage = new MapStorage();
    useRecordStore.getState().init(storage);
    expect(useRecordStore.getState().bundle?.product.id).toBe('current-project');
  });
});

describe('recordStore mutations', () => {
  it('addFiles dedupes by id and persists', () => {
    const storage = new MapStorage();
    const store = createRecordStore();
    store.getState().init(storage);
    store.getState().addFiles([fileRef(), fileRef({ id: 'file-2', name: 'bom.csv', kind: 'bom-csv' })]);
    store.getState().addFiles([fileRef({ name: 'renamed.zip' })]);
    expect(store.getState().bundle?.files).toHaveLength(2);
    expect(loadBundle(storage)?.files).toHaveLength(2);
  });

  it('freeze persists frozenAt/hash that survive reload in a new store', async () => {
    const storage = new MapStorage();
    const store = createRecordStore();
    store.getState().init(storage);
    store.getState().addFiles([fileRef()]);
    store.getState().addDraftRevision(draftRevision());
    await store.getState().freeze('rev-1', [fileRef()]);

    const frozen = store.getState().bundle?.revisions[0];
    expect(frozen?.frozenAt).toBeTruthy();
    expect(frozen?.hash).toBeTruthy();
    expect(isSha256Hex(frozen?.hash ?? '')).toBe(true);
    expect(frozen && isFrozenRevision(frozen)).toBe(true);

    const reloaded = createRecordStore();
    reloaded.getState().init(storage);
    const reloadedRev = reloaded.getState().bundle?.revisions[0];
    expect(reloadedRev?.frozenAt).toBe(frozen?.frozenAt);
    expect(reloadedRev?.hash).toBe(frozen?.hash);
  });

  it('addUnit rejects a duplicate serial within the same build', () => {
    const storage = new MapStorage();
    const store = createRecordStore();
    store.getState().init(storage);
    store.getState().addBuild({ id: 'build-1', productId: 'current-project', revisionId: 'rev-1' });
    store.getState().addUnit({ serial: 'SN-001', buildId: 'build-1' });
    expect(() => store.getState().addUnit({ serial: 'SN-001', buildId: 'build-1' })).toThrow(Error);
    expect(store.getState().bundle?.units).toHaveLength(1);
    expect(loadBundle(storage)?.units).toHaveLength(1);

    // Same serial in a different build is allowed.
    store.getState().addBuild({ id: 'build-2', productId: 'current-project', revisionId: 'rev-1' });
    store.getState().addUnit({ serial: 'SN-001', buildId: 'build-2' });
    expect(store.getState().bundle?.units).toHaveLength(2);
  });

  it('recordTestRun stores the derived verdict: blocked without evidence', () => {
    const storage = new MapStorage();
    const store = createRecordStore();
    store.getState().init(storage);
    store.getState().addProcedure({ id: 'proc-1', name: 'Power-on' });

    // Caller claims 'pass' but attaches no evidence: stored verdict must be derived.
    store.getState().recordTestRun({
      unitSerial: 'SN-001',
      revisionId: 'rev-1',
      firmwareHash: FW_HASH,
      procedureId: 'proc-1',
      measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
      evidenceFileIds: [],
      verdict: 'pass',
    });
    expect(store.getState().bundle?.testRuns[0]?.verdict).toBe('blocked');
    expect(loadBundle(storage)?.testRuns[0]?.verdict).toBe('blocked');

    store.getState().recordTestRun({
      unitSerial: 'SN-001',
      revisionId: 'rev-1',
      firmwareHash: FW_HASH,
      procedureId: 'proc-1',
      measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
      evidenceFileIds: ['file-1'],
    });
    expect(store.getState().bundle?.testRuns[1]?.verdict).toBe('pass');
  });

  it('keeps previous in-memory state untouched when persistence fails', () => {
    const storage = new FlakyStorage();
    const store = createRecordStore();
    store.getState().init(storage);
    const before = store.getState().bundle;

    storage.failWrites = true;
    store.getState().addFiles([fileRef()]);
    expect(store.getState().bundle).toBe(before);
    expect(store.getState().bundle?.files).toHaveLength(0);
    expect(store.getState().loadError).toContain('storage full');
    expect(loadBundle(storage)?.files).toHaveLength(0);
  });
});

describe('recordStore setUnitFirmware', () => {
  function storeWithUnit(storage: StorageLike) {
    const store = createRecordStore();
    store.getState().init(storage);
    store.getState().addBuild({ id: 'build-1', productId: 'current-project', revisionId: 'rev-1' });
    store.getState().addUnit({ serial: 'SN-001', buildId: 'build-1' });
    return store;
  }

  it('stamps the firmware hash, persists it, and keeps it after reload', () => {
    const storage = new MapStorage();
    const store = storeWithUnit(storage);
    store.getState().setUnitFirmware('SN-001', FW_HASH);
    expect(store.getState().bundle?.units[0]?.firmwareHash).toBe(FW_HASH);
    expect(loadBundle(storage)?.units[0]?.firmwareHash).toBe(FW_HASH);

    const reloaded = createRecordStore();
    reloaded.getState().init(storage);
    expect(reloaded.getState().bundle?.units[0]?.firmwareHash).toBe(FW_HASH);

    // Re-stamping a different hash replaces the previous one.
    reloaded.getState().setUnitFirmware('SN-001', HASH_A);
    expect(reloaded.getState().bundle?.units[0]?.firmwareHash).toBe(HASH_A);
    expect(loadBundle(storage)?.units[0]?.firmwareHash).toBe(HASH_A);
  });

  it('throws for an unknown serial and stamps nothing', () => {
    const storage = new MapStorage();
    const store = storeWithUnit(storage);
    const before = store.getState().bundle;
    expect(() => store.getState().setUnitFirmware('SN-999', FW_HASH)).toThrow(
      new Error('Unknown unit serial: SN-999'),
    );
    expect(store.getState().bundle).toBe(before);
    expect(store.getState().bundle?.units[0]?.firmwareHash).toBeUndefined();
    expect(loadBundle(storage)?.units[0]?.firmwareHash).toBeUndefined();
  });

  it('throws for a non-SHA-256 firmware hash and never stamps it', () => {
    const storage = new MapStorage();
    const store = storeWithUnit(storage);
    const before = store.getState().bundle;
    for (const bad of ['v1.2.3', '', 'a'.repeat(63), 'g'.repeat(64)]) {
      expect(() => store.getState().setUnitFirmware('SN-001', bad)).toThrow(Error);
    }
    expect(store.getState().bundle).toBe(before);
    expect(store.getState().bundle?.units[0]?.firmwareHash).toBeUndefined();
    expect(loadBundle(storage)?.units[0]?.firmwareHash).toBeUndefined();
  });

  it('re-stamping the same hash is a no-op with no save', () => {
    const storage = new FlakyStorage();
    const store = storeWithUnit(storage);
    store.getState().setUnitFirmware('SN-001', FW_HASH);
    const before = store.getState().bundle;

    // Any save attempt would now fail and set loadError via commit.
    storage.failWrites = true;
    store.getState().setUnitFirmware('SN-001', FW_HASH);
    expect(store.getState().bundle).toBe(before);
    expect(store.getState().loadError).toBeNull();
    expect(store.getState().bundle?.units[0]?.firmwareHash).toBe(FW_HASH);
  });

  it('throws when the store is not initialized', () => {
    const store = createRecordStore();
    expect(() => store.getState().setUnitFirmware('SN-001', FW_HASH)).toThrow(Error);
    expect(store.getState().bundle).toBeNull();
  });

  it('keeps the previous bundle and sets loadError when persistence fails', () => {
    const storage = new FlakyStorage();
    const store = storeWithUnit(storage);
    const before = store.getState().bundle;

    storage.failWrites = true;
    // Mirrors the other actions: commit reports via loadError, no rethrow.
    expect(() => store.getState().setUnitFirmware('SN-001', FW_HASH)).not.toThrow();
    expect(store.getState().bundle).toBe(before);
    expect(store.getState().bundle?.units[0]?.firmwareHash).toBeUndefined();
    expect(store.getState().loadError).toContain('storage full');
    expect(loadBundle(storage)?.units[0]?.firmwareHash).toBeUndefined();
  });
});
