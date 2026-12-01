import { describe, expect, it } from 'vitest';
import { describeRevision, summarizeBundle } from '../record/inspect';
import type {
  DesignFileRef,
  RecordBundle,
  Revision,
  TestRun,
} from '../record/types';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);

function fileRef(overrides: Partial<DesignFileRef> = {}): DesignFileRef {
  return {
    id: 'file-1',
    name: 'gerbers.zip',
    kind: 'gerber-zip',
    sha256: HASH_A,
    sizeBytes: 100,
    ...overrides,
  };
}

function frozenRev(overrides: Partial<Revision> = {}): Revision {
  return {
    id: 'rev-frozen-1',
    productId: 'prod-1',
    name: 'Rev A',
    fileIds: ['file-1', 'file-2'],
    bom: [
      { refdes: 'R1', mpn: 'RC0402', quantity: 1 },
      { refdes: 'U1', mpn: 'MCU1', quantity: 1 },
    ],
    frozenAt: '2026-01-15T10:30:00.000Z',
    hash: HASH_B,
    ...overrides,
  };
}

function draftRev(overrides: Partial<Revision> = {}): Revision {
  return {
    id: 'rev-draft',
    productId: 'prod-1',
    name: 'Rev B draft',
    fileIds: ['file-2', 'file-missing', 'file-1'],
    bom: [{ refdes: 'R1', mpn: 'RC0402', quantity: 2 }],
    hash: '',
    ...overrides,
  };
}

function run(overrides: Partial<TestRun> = {}): TestRun {
  return {
    id: 'run-1',
    unitSerial: 'SN-001',
    revisionId: 'rev-frozen-1',
    firmwareHash: HASH_C,
    procedureId: 'proc-1',
    measurements: [],
    evidenceFileIds: [],
    verdict: 'pass',
    ...overrides,
  };
}

function makeBundle(overrides: Partial<RecordBundle> = {}): RecordBundle {
  return {
    version: 1,
    product: { id: 'prod-1', name: 'Widget', createdAt: '2026-01-01T00:00:00.000Z' },
    items: [],
    files: [
      fileRef(),
      fileRef({ id: 'file-2', name: 'bom.csv', kind: 'bom-csv', sha256: HASH_B, sizeBytes: 50 }),
    ],
    revisions: [
      frozenRev(),
      frozenRev({
        id: 'rev-frozen-2',
        name: 'Rev A.1',
        frozenAt: '2026-02-01T09:00:00.000Z',
        hash: HASH_C,
        fileIds: ['file-1'],
        bom: [{ refdes: 'R1', mpn: 'RC0402', quantity: 1 }],
      }),
      draftRev(),
    ],
    changes: [
      {
        id: 'chg-open-unset',
        productId: 'prod-1',
        title: 'No target yet',
        createdAt: '2026-02-02T00:00:00.000Z',
      },
      {
        id: 'chg-open-draft',
        productId: 'prod-1',
        fromRevisionId: 'rev-frozen-2',
        toRevisionId: 'rev-draft',
        title: 'Targets draft',
        createdAt: '2026-02-03T00:00:00.000Z',
      },
      {
        id: 'chg-closed',
        productId: 'prod-1',
        fromRevisionId: 'rev-frozen-1',
        toRevisionId: 'rev-frozen-2',
        title: 'Targets frozen',
        createdAt: '2026-02-04T00:00:00.000Z',
      },
      {
        id: 'chg-open-missing',
        productId: 'prod-1',
        toRevisionId: 'rev-nope',
        title: 'Targets missing revision',
        createdAt: '2026-02-05T00:00:00.000Z',
      },
    ],
    builds: [
      { id: 'build-1', productId: 'prod-1', revisionId: 'rev-frozen-1' },
      { id: 'build-2', productId: 'prod-1', revisionId: 'rev-draft' },
      { id: 'build-3', productId: 'prod-1', revisionId: 'rev-frozen-1' },
    ],
    units: [
      { serial: 'SN-001', buildId: 'build-1', firmwareHash: HASH_C },
      { serial: 'SN-002', buildId: 'build-1', firmwareHash: HASH_C },
      { serial: 'SN-003', buildId: 'build-2' },
      { serial: 'SN-004', buildId: 'build-2', firmwareHash: '' },
    ],
    procedures: [{ id: 'proc-1', name: 'ICT' }],
    testRuns: [
      run(),
      run({ id: 'run-2', verdict: 'pass', revisionId: 'rev-draft' }),
      run({ id: 'run-3', verdict: 'fail' }),
      run({ id: 'run-4', verdict: 'blocked' }),
      // skipped is not in TestRunVerdict; runtime bundles may carry it
      run({ id: 'run-5', verdict: 'skipped' as TestRun['verdict'] }),
    ],
    ...overrides,
  };
}

describe('summarizeBundle', () => {
  it('returns {loaded:false} for null', () => {
    expect(summarizeBundle(null)).toEqual({ loaded: false });
  });

  it('summarizes counts, firmware stamping, verdicts, and product name', () => {
    const summary = summarizeBundle(makeBundle());
    if (!summary.loaded) throw new Error('expected loaded');
    expect(summary.productName).toBe('Widget');
    expect(summary.counts).toEqual({
      files: 2,
      revisions: 3,
      frozenRevisions: 2,
      builds: 3,
      units: 4,
      procedures: 1,
      testRuns: 5,
      changes: 4,
    });
    expect(summary.unitsByFirmware).toEqual({ stamped: 2, unstamped: 2 });
    expect(summary.verdictCounts).toEqual({ pass: 2, fail: 1, blocked: 1, skipped: 1 });
  });

  it('latestFrozen is the max frozenAt by ISO string compare, ignoring drafts', () => {
    const summary = summarizeBundle(makeBundle());
    if (!summary.loaded) throw new Error('expected loaded');
    expect(summary.latestFrozen).toEqual({
      id: 'rev-frozen-2',
      name: 'Rev A.1',
      hash: HASH_C,
      frozenAt: '2026-02-01T09:00:00.000Z',
      bomLines: 1,
      fileCount: 1,
    });
  });

  it('latestFrozen keeps the first revision on a frozenAt tie', () => {
    const bundle = makeBundle({
      revisions: [
        frozenRev({ id: 'tie-first' }),
        frozenRev({ id: 'tie-second' }),
      ],
    });
    const summary = summarizeBundle(bundle);
    if (!summary.loaded) throw new Error('expected loaded');
    expect(summary.latestFrozen?.id).toBe('tie-first');
  });

  it('latestFrozen is null when no revision is frozen', () => {
    const summary = summarizeBundle(makeBundle({ revisions: [draftRev()] }));
    if (!summary.loaded) throw new Error('expected loaded');
    expect(summary.latestFrozen).toBeNull();
    expect(summary.counts.frozenRevisions).toBe(0);
  });

  it('openChanges = unset target, draft target, or missing target; frozen target is closed', () => {
    const summary = summarizeBundle(makeBundle());
    if (!summary.loaded) throw new Error('expected loaded');
    expect(summary.openChanges.map((c) => c.id)).toEqual([
      'chg-open-unset',
      'chg-open-draft',
      'chg-open-missing',
    ]);
  });

  it('does not mutate the bundle and is deterministic', () => {
    const bundle = makeBundle();
    const snapshot = JSON.stringify(bundle);
    const a = summarizeBundle(bundle);
    const b = summarizeBundle(bundle);
    expect(JSON.stringify(bundle)).toBe(snapshot);
    expect(a).toEqual(b);
    if (!a.loaded) throw new Error('expected loaded');
    expect(a.openChanges).not.toBe(bundle.changes);
  });

  it('handles an empty bundle', () => {
    const summary = summarizeBundle(
      makeBundle({ files: [], revisions: [], changes: [], builds: [], units: [], procedures: [], testRuns: [] }),
    );
    if (!summary.loaded) throw new Error('expected loaded');
    expect(summary.counts).toEqual({
      files: 0,
      revisions: 0,
      frozenRevisions: 0,
      builds: 0,
      units: 0,
      procedures: 0,
      testRuns: 0,
      changes: 0,
    });
    expect(summary.latestFrozen).toBeNull();
    expect(summary.unitsByFirmware).toEqual({ stamped: 0, unstamped: 0 });
    expect(summary.verdictCounts).toEqual({ pass: 0, fail: 0, blocked: 0, skipped: 0 });
    expect(summary.openChanges).toEqual([]);
  });
});

describe('describeRevision', () => {
  it('returns null for unknown revision or null bundle', () => {
    expect(describeRevision(makeBundle(), 'rev-nope')).toBeNull();
    expect(describeRevision(null, 'rev-frozen-1')).toBeNull();
  });

  it('resolves files in fileIds order and lists missing ids', () => {
    const desc = describeRevision(makeBundle(), 'rev-draft');
    if (desc === null) throw new Error('expected description');
    expect(desc.revision.id).toBe('rev-draft');
    expect(desc.files.map((f) => f.id)).toEqual(['file-2', 'file-1']);
    expect(desc.missingFileIds).toEqual(['file-missing']);
    expect(desc.builds.map((b) => b.id)).toEqual(['build-2']);
    expect(desc.runs.map((r) => r.id)).toEqual(['run-2']);
    expect(desc.testRuns).toBe(desc.runs);
  });

  it('returns all builds and runs for a frozen revision in bundle order', () => {
    const desc = describeRevision(makeBundle(), 'rev-frozen-1');
    if (desc === null) throw new Error('expected description');
    expect(desc.files.map((f) => f.id)).toEqual(['file-1', 'file-2']);
    expect(desc.missingFileIds).toEqual([]);
    expect(desc.builds.map((b) => b.id)).toEqual(['build-1', 'build-3']);
    expect(desc.runs.map((r) => r.id)).toEqual(['run-1', 'run-3', 'run-4', 'run-5']);
  });

  it('does not mutate the bundle', () => {
    const bundle = makeBundle();
    const snapshot = JSON.stringify(bundle);
    describeRevision(bundle, 'rev-draft');
    expect(JSON.stringify(bundle)).toBe(snapshot);
  });
});
