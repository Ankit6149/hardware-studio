import { describe, expect, it } from 'vitest';
import { RecordValidationError } from '../record/errors';
import {
  clearBundle,
  emptyBundle,
  loadBundle,
  MapStorage,
  RECORD_KEY,
  saveBundle,
} from '../record/repository';
import type { RecordBundle } from '../record/types';

const HASH_A = 'a'.repeat(64);
const FW_HASH = '0123456789abcdef'.repeat(4);
const PRODUCT = { id: 'prod-1', name: 'Widget', createdAt: '2026-01-01T00:00:00.000Z' };

function richBundle(): RecordBundle {
  return {
    version: 1,
    product: { ...PRODUCT, description: 'A widget', tags: ['alpha'] },
    items: [{ id: 'item-1', productId: 'prod-1', mpn: 'RC0402FR-0710KL', manufacturer: 'Yageo' }],
    files: [
      { id: 'file-1', name: 'gerbers.zip', kind: 'gerber-zip', sha256: HASH_A, sizeBytes: 1234 },
    ],
    revisions: [
      {
        id: 'rev-1',
        productId: 'prod-1',
        name: 'Rev A',
        fileIds: ['file-1'],
        bom: [{ refdes: 'R1', mpn: 'RC0402FR-0710KL', quantity: 2, value: '10k' }],
        firmwareTag: 'v1.0.0',
        frozenAt: '2026-01-15T10:30:00.000Z',
        hash: HASH_A,
      },
      { id: 'rev-2', productId: 'prod-1', name: 'Rev B draft', fileIds: [], bom: [], hash: '' },
    ],
    changes: [
      { id: 'chg-1', productId: 'prod-1', title: 'Init', createdAt: '2026-01-02T00:00:00.000Z' },
    ],
    builds: [{ id: 'build-1', productId: 'prod-1', revisionId: 'rev-1', quantity: 5 }],
    units: [{ serial: 'SN-001', buildId: 'build-1', firmwareHash: FW_HASH }],
    procedures: [
      {
        id: 'proc-1',
        name: 'Power-on',
        requiredMeasurements: [{ name: 'vcc_3v3', unit: 'V', min: 3.135, max: 3.465 }],
      },
    ],
    testRuns: [
      {
        id: 'run-1',
        unitSerial: 'SN-001',
        revisionId: 'rev-1',
        firmwareHash: FW_HASH,
        procedureId: 'proc-1',
        measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
        evidenceFileIds: ['file-1'],
        verdict: 'pass',
      },
    ],
  };
}

describe('emptyBundle', () => {
  it('creates a v1 bundle with empty arrays', () => {
    const bundle = emptyBundle(PRODUCT);
    expect(bundle.version).toBe(1);
    expect(bundle.product).toEqual(PRODUCT);
    expect(bundle.items).toEqual([]);
    expect(bundle.files).toEqual([]);
    expect(bundle.revisions).toEqual([]);
    expect(bundle.changes).toEqual([]);
    expect(bundle.builds).toEqual([]);
    expect(bundle.units).toEqual([]);
    expect(bundle.procedures).toEqual([]);
    expect(bundle.testRuns).toEqual([]);
  });
});

describe('saveBundle / loadBundle', () => {
  it('round-trips a rich bundle losslessly', () => {
    const storage = new MapStorage();
    const bundle = richBundle();
    saveBundle(storage, bundle);
    expect(storage.getItem(RECORD_KEY)).not.toBeNull();
    expect(loadBundle(storage)).toEqual(bundle);
  });

  it('round-trips an empty bundle', () => {
    const storage = new MapStorage();
    saveBundle(storage, emptyBundle(PRODUCT));
    expect(loadBundle(storage)).toEqual(emptyBundle(PRODUCT));
  });

  it('returns null when nothing is stored', () => {
    expect(loadBundle(new MapStorage())).toBeNull();
  });

  it('throws RecordValidationError on corrupt JSON, never an empty bundle', () => {
    const storage = new MapStorage();
    storage.setItem(RECORD_KEY, '{not json');
    expect(() => loadBundle(storage)).toThrow(RecordValidationError);
  });

  it('throws RecordValidationError on valid JSON that is not a valid bundle', () => {
    const storage = new MapStorage();
    storage.setItem(RECORD_KEY, JSON.stringify({ version: 99 }));
    expect(() => loadBundle(storage)).toThrow(RecordValidationError);
  });

  it('throws on an invalid bundle and writes nothing', () => {
    const storage = new MapStorage();
    const invalid = { ...emptyBundle(PRODUCT), version: 2 } as unknown as RecordBundle;
    expect(() => saveBundle(storage, invalid)).toThrow(RecordValidationError);
    expect(storage.getItem(RECORD_KEY)).toBeNull();
  });

  it('a failed save preserves the previously stored bundle', () => {
    const storage = new MapStorage();
    saveBundle(storage, richBundle());
    const invalid = { ...richBundle(), product: { id: '', name: '', createdAt: '' } };
    expect(() => saveBundle(storage, invalid)).toThrow(RecordValidationError);
    expect(loadBundle(storage)).toEqual(richBundle());
  });
});

describe('clearBundle', () => {
  it('removes the stored bundle so loadBundle returns null', () => {
    const storage = new MapStorage();
    saveBundle(storage, emptyBundle(PRODUCT));
    clearBundle(storage);
    expect(loadBundle(storage)).toBeNull();
    expect(storage.getItem(RECORD_KEY)).toBeNull();
  });
});
