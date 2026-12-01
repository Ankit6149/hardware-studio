import { describe, expect, it } from 'vitest';
import { canonicalJson, isSha256Hex, sha256Hex } from '../record/canonical';
import {
  CanonicalJsonError,
  FrozenRevisionError,
  RecordSpineError,
  RecordValidationError,
} from '../record/errors';
import {
  bomLineKey,
  computeRevisionHash,
  diffRevisions,
  freezeRevision,
  isFrozenRevision,
  renameRevision,
  withBom,
} from '../record/revision';
import { deserialize, deserializeRecord, serialize, serializeRecord } from '../record/serialize';
import { evaluateTestRun, withEvaluatedVerdict } from '../record/testRun';
import type { TestRunEvaluationInput } from '../record/testRun';
import { isGatePassing } from '../record/types';
import type { BomLine, DesignFileRef, RecordBundle, Revision, TestRun } from '../record/types';

/** sha256('abc') — FIPS 180-4 example vector. */
const SHA256_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
/** sha256('') — well-known empty-input vector. */
const SHA256_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const FW_HASH = '0123456789abcdef'.repeat(4);
const FROZEN_AT = '2026-01-15T10:30:00.000Z';

function bomLine(overrides: Partial<BomLine> = {}): BomLine {
  return {
    refdes: 'R1',
    mpn: 'RC0402FR-0710KL',
    quantity: 1,
    manufacturer: 'Yageo',
    value: '10k',
    package: '0402',
    ...overrides,
  };
}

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
    productId: 'prod-1',
    name: 'Rev A',
    fileIds: ['file-1'],
    bom: [bomLine()],
    hash: '',
    ...overrides,
  };
}

function validTestInput(overrides: Partial<TestRunEvaluationInput> = {}): TestRunEvaluationInput {
  return {
    unitSerial: 'SN-001',
    revisionId: 'rev-1',
    firmwareHash: FW_HASH,
    procedureId: 'proc-1',
    measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
    evidenceFileIds: ['file-evidence-1'],
    ...overrides,
  };
}

/** Awaits a promise expected to reject and returns the rejection reason. */
async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject, but it resolved');
}

describe('canonicalJson', () => {
  it('is stable regardless of object key insertion order', () => {
    const first = { b: 2, a: 1, c: { z: 'last', y: [3, 1], x: true } };
    const second = { c: { x: true, y: [3, 1], z: 'last' }, a: 1, b: 2 };
    expect(canonicalJson(first)).toBe(canonicalJson(second));
    expect(canonicalJson(first)).toBe('{"a":1,"b":2,"c":{"x":true,"y":[3,1],"z":"last"}}');
  });

  it('sorts nested object keys lexicographically', () => {
    expect(canonicalJson({ b: { d: 4, c: 3 }, a: 1 })).toBe('{"a":1,"b":{"c":3,"d":4}}');
  });

  it('preserves array order (arrays are ordered data)', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
    expect(canonicalJson([3, 1, 2])).not.toBe(canonicalJson([1, 2, 3]));
  });

  it('omits undefined object values', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });

  it('serializes primitives and null', () => {
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson('hi "x"')).toBe('"hi \\"x\\""');
    expect(canonicalJson(42.5)).toBe('42.5');
  });

  it('rejects NaN instead of coercing it to null', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ value: Number.NaN })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ value: Number.NaN })).toThrow(/Non-finite number/);
    expect(() => canonicalJson([1, Number.NaN])).toThrow(CanonicalJsonError);
  });

  it('rejects Infinity and -Infinity', () => {
    expect(() => canonicalJson(Number.POSITIVE_INFINITY)).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ n: Number.NEGATIVE_INFINITY })).toThrow(CanonicalJsonError);
  });

  it('rejects class instances', () => {
    class Widget {
      x = 1;
    }
    expect(() => canonicalJson(new Widget())).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ widget: new Widget() })).toThrow(/Non-plain object/);
  });

  it('rejects Date instances (non-plain objects)', () => {
    expect(() => canonicalJson(new Date('2026-01-01T00:00:00.000Z'))).toThrow(CanonicalJsonError);
  });

  it('rejects undefined array elements, functions, symbols and bigints', () => {
    expect(() => canonicalJson([1, undefined])).toThrow(CanonicalJsonError);
    expect(() => canonicalJson(() => 1)).toThrow(CanonicalJsonError);
    expect(() => canonicalJson(Symbol('s'))).toThrow(CanonicalJsonError);
    expect(() => canonicalJson(BigInt(10))).toThrow(CanonicalJsonError);
    expect(() => canonicalJson(undefined)).toThrow(CanonicalJsonError);
  });

  it('throws a RecordSpineError with code and blockers', () => {
    let caught: unknown;
    try {
      canonicalJson(Number.NaN);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CanonicalJsonError);
    expect(caught).toBeInstanceOf(RecordSpineError);
    const spine = caught as RecordSpineError;
    expect(spine.code).toBe('canonical-json');
    expect(spine.name).toBe('CanonicalJsonError');
    expect(spine.blockers.length).toBeGreaterThan(0);
    expect(spine.blockers[0]).toBe(spine.message);
  });
});

describe('sha256Hex', () => {
  it("matches the known vector sha256('abc')", async () => {
    await expect(sha256Hex('abc')).resolves.toBe(SHA256_ABC);
  });

  it("matches the known vector sha256('')", async () => {
    await expect(sha256Hex('')).resolves.toBe(SHA256_EMPTY);
  });

  it('hashes Uint8Array input identically to its string form', async () => {
    const bytes = new TextEncoder().encode('abc');
    await expect(sha256Hex(bytes)).resolves.toBe(SHA256_ABC);
  });

  it('returns 64-char lowercase hex', async () => {
    const hash = await sha256Hex('hardware studio');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(isSha256Hex(hash)).toBe(true);
  });

  it('is deterministic and input-sensitive', async () => {
    await expect(sha256Hex('abc')).resolves.toBe(await sha256Hex('abc'));
    await expect(sha256Hex('abd')).resolves.not.toBe(SHA256_ABC);
  });

  it('isSha256Hex accepts only 64-char hex', () => {
    expect(isSha256Hex(SHA256_ABC)).toBe(true);
    expect(isSha256Hex(SHA256_ABC.toUpperCase())).toBe(true);
    expect(isSha256Hex('abc')).toBe(false);
    expect(isSha256Hex('g'.repeat(64))).toBe(false);
    expect(isSha256Hex('a'.repeat(63))).toBe(false);
    expect(isSha256Hex('a'.repeat(65))).toBe(false);
    expect(isSha256Hex('')).toBe(false);
  });
});

describe('freezeRevision', () => {
  it('computes a 64-char hex hash, stamps frozenAt and preserves content', async () => {
    const draft = draftRevision({ firmwareTag: 'v1.2.0', parentRevisionId: 'rev-0' });
    const frozen = await freezeRevision(draft, [fileRef()], FROZEN_AT);
    expect(frozen.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(isSha256Hex(frozen.hash)).toBe(true);
    expect(frozen.frozenAt).toBe(FROZEN_AT);
    expect(frozen.id).toBe('rev-1');
    expect(frozen.productId).toBe('prod-1');
    expect(frozen.name).toBe('Rev A');
    expect(frozen.firmwareTag).toBe('v1.2.0');
    expect(frozen.parentRevisionId).toBe('rev-0');
    expect(frozen.fileIds).toEqual(['file-1']);
    expect(frozen.bom).toEqual([bomLine()]);
    expect(isFrozenRevision(frozen)).toBe(true);
  });

  it('hash equals computeRevisionHash of the draft', async () => {
    const draft = draftRevision();
    const files = [fileRef()];
    const expected = await computeRevisionHash(draft, files);
    const frozen = await freezeRevision(draft, files, FROZEN_AT);
    expect(frozen.hash).toBe(expected);
  });

  it('deep-freezes the revision, its BOM lines and its arrays', async () => {
    const frozen = await freezeRevision(draftRevision(), [fileRef()], FROZEN_AT);
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.bom)).toBe(true);
    expect(Object.isFrozen(frozen.bom[0])).toBe(true);
    expect(Object.isFrozen(frozen.fileIds)).toBe(true);
    expect(() => {
      frozen.fileIds.push('file-2');
    }).toThrow(TypeError);
    expect(() => {
      frozen.bom.push(bomLine({ refdes: 'R9' }));
    }).toThrow(TypeError);
    const nameBefore = frozen.name;
    try {
      (frozen as { name: string }).name = 'Mutated';
    } catch {
      // Strict-mode assignment to a frozen object throws; either way it must not stick.
    }
    expect(frozen.name).toBe(nameBefore);
  });

  it('does not mutate the input draft', async () => {
    const draft = draftRevision();
    const snapshot = JSON.parse(JSON.stringify(draft)) as Revision;
    const frozen = await freezeRevision(draft, [fileRef()], FROZEN_AT);
    expect(frozen).not.toBe(draft);
    expect(frozen.bom).not.toBe(draft.bom);
    expect(frozen.bom[0]).not.toBe(draft.bom[0]);
    expect(frozen.fileIds).not.toBe(draft.fileIds);
    expect(draft).toEqual(snapshot);
    expect(draft.hash).toBe('');
    expect(draft.frozenAt).toBeUndefined();
    expect(Object.isFrozen(draft)).toBe(false);
    expect(Object.isFrozen(draft.bom)).toBe(false);
    expect(isFrozenRevision(draft)).toBe(false);
  });

  it('re-freezing an already-frozen revision throws FrozenRevisionError', async () => {
    const frozen = await freezeRevision(draftRevision(), [fileRef()], FROZEN_AT);
    await expect(freezeRevision(frozen, [fileRef()], FROZEN_AT)).rejects.toThrow(FrozenRevisionError);
    const error = await captureRejection(freezeRevision(frozen));
    expect(error).toBeInstanceOf(FrozenRevisionError);
    expect((error as RecordSpineError).code).toBe('frozen-revision');
    expect((error as RecordSpineError).blockers).toEqual(['revision rev-1 is frozen']);
  });

  it('rejects a revision that only carries frozenAt (not yet Object.frozen)', async () => {
    const stamped: Revision = { ...draftRevision(), frozenAt: FROZEN_AT, hash: HASH_A };
    expect(isFrozenRevision(stamped)).toBe(true);
    await expect(freezeRevision(stamped)).rejects.toThrow(FrozenRevisionError);
  });

  const invalidBomCases: Array<{ label: string; line: BomLine; pattern: RegExp }> = [
    { label: 'negative quantity', line: bomLine({ quantity: -1 }), pattern: /quantity must be a non-negative integer/ },
    { label: 'fractional quantity', line: bomLine({ quantity: 1.5 }), pattern: /quantity must be a non-negative integer/ },
    { label: 'NaN quantity', line: bomLine({ quantity: Number.NaN }), pattern: /quantity must be a non-negative integer/ },
    { label: 'empty refdes', line: bomLine({ refdes: '  ' }), pattern: /refdes is empty/ },
    { label: 'empty mpn', line: bomLine({ mpn: '' }), pattern: /mpn is empty/ },
  ];
  for (const { label, line, pattern } of invalidBomCases) {
    it(`invalid BOM (${label}) throws RecordValidationError with blockers`, async () => {
      const error = await captureRejection(freezeRevision(draftRevision({ bom: [line] }), [fileRef()]));
      expect(error).toBeInstanceOf(RecordValidationError);
      expect(error).toBeInstanceOf(RecordSpineError);
      const validation = error as RecordValidationError;
      expect(validation.code).toBe('validation');
      expect(validation.name).toBe('RecordValidationError');
      expect(validation.blockers.length).toBeGreaterThanOrEqual(1);
      expect(validation.blockers.join('; ')).toMatch(pattern);
      expect(validation.message).toContain(validation.blockers[0]);
    });
  }

  it('collects every BOM blocker at once, including duplicates', async () => {
    const draft = draftRevision({
      bom: [
        bomLine({ refdes: '', mpn: '', quantity: -2 }),
        bomLine({ refdes: 'R2', mpn: 'X' }),
        bomLine({ refdes: 'R2', mpn: 'X' }),
      ],
    });
    const error = await captureRejection(freezeRevision(draft, [fileRef()]));
    expect(error).toBeInstanceOf(RecordValidationError);
    const { blockers } = error as RecordValidationError;
    expect(blockers.join('\n')).toMatch(/bom\[0\] refdes is empty/);
    expect(blockers.join('\n')).toMatch(/bom\[0\] mpn is empty/);
    expect(blockers.join('\n')).toMatch(/duplicate BOM line for refdes "R2" mpn "X"/);
    expect(blockers.length).toBeGreaterThanOrEqual(4);
  });

  it('rejects unresolved or malformed pinned file hashes with blockers', async () => {
    const missing = await captureRejection(freezeRevision(draftRevision(), []));
    expect(missing).toBeInstanceOf(RecordValidationError);
    expect((missing as RecordValidationError).blockers.join('; ')).toMatch(/has no DesignFileRef/);

    const badHash = await captureRejection(
      freezeRevision(draftRevision(), [fileRef({ sha256: 'not-a-hash' })]),
    );
    expect(badHash).toBeInstanceOf(RecordValidationError);
    expect((badHash as RecordValidationError).blockers.join('; ')).toMatch(/not a 64-char hex digest/);
  });

  it('hash changes when a BOM quantity changes', async () => {
    const files = [fileRef()];
    const before = await freezeRevision(draftRevision({ bom: [bomLine({ quantity: 1 })] }), files, FROZEN_AT);
    const after = await freezeRevision(draftRevision({ bom: [bomLine({ quantity: 2 })] }), files, FROZEN_AT);
    expect(after.hash).not.toBe(before.hash);
    await expect(computeRevisionHash(draftRevision({ bom: [bomLine({ quantity: 1 })] }), files)).resolves.toBe(before.hash);
  });

  it('hash changes when a pinned file hash changes', async () => {
    const draft = draftRevision();
    const before = await freezeRevision(draft, [fileRef({ sha256: HASH_A })], FROZEN_AT);
    const after = await freezeRevision(draft, [fileRef({ sha256: HASH_B })], FROZEN_AT);
    expect(after.hash).not.toBe(before.hash);
    expect(after.fileIds).toEqual(before.fileIds);
  });

  it('hash is stable across BOM line reordering and does not depend on revision id', async () => {
    const files = [fileRef()];
    const lines = [bomLine(), bomLine({ refdes: 'C1', mpn: 'CL05A106', value: '10u' })];
    const forward = await computeRevisionHash(draftRevision({ bom: lines }), files);
    const reversed = await computeRevisionHash(draftRevision({ bom: [...lines].reverse() }), files);
    const otherId = await computeRevisionHash(draftRevision({ id: 'rev-99', bom: lines }), files);
    expect(reversed).toBe(forward);
    expect(otherId).toBe(forward);
  });

  it('withBom on a frozen revision throws FrozenRevisionError', async () => {
    const frozen = await freezeRevision(draftRevision(), [fileRef()], FROZEN_AT);
    expect(() => withBom(frozen, [bomLine({ quantity: 9 })])).toThrow(FrozenRevisionError);
    expect(() => withBom(frozen, [])).toThrow(/is frozen and cannot be edited/);
    expect(() => renameRevision(frozen, 'Rev B')).toThrow(FrozenRevisionError);
  });

  it('withBom on a draft returns a new draft with hash reset and input untouched', () => {
    const draft = draftRevision({ hash: HASH_A });
    const updated = withBom(draft, [bomLine({ refdes: 'U1', mpn: 'STM32F4', quantity: 1 })]);
    expect(updated).not.toBe(draft);
    expect(updated.hash).toBe('');
    expect(updated.frozenAt).toBeUndefined();
    expect(updated.bom).toEqual([bomLine({ refdes: 'U1', mpn: 'STM32F4', quantity: 1 })]);
    expect(draft.hash).toBe(HASH_A);
    expect(draft.bom).toEqual([bomLine()]);
  });

  it('bomLineKey is refdes + mpn identity', () => {
    expect(bomLineKey({ refdes: 'R1', mpn: 'X' })).toBe('R1\u0000X');
    expect(bomLineKey({ refdes: 'R1', mpn: 'X' })).not.toBe(bomLineKey({ refdes: 'R1', mpn: 'Y' }));
  });
});

describe('diffRevisions', () => {
  const r1 = bomLine({ refdes: 'R1', mpn: 'MPN-A', quantity: 1 });
  const r2 = bomLine({ refdes: 'R2', mpn: 'MPN-B', quantity: 2 });
  const r3 = bomLine({ refdes: 'R3', mpn: 'MPN-C', quantity: 3 });

  it('reports added, removed and changed BOM lines with changed field names', () => {
    const before = draftRevision({ bom: [r1, r2, r3], firmwareTag: 'v1.0' });
    const r1After = bomLine({ refdes: 'R1', mpn: 'MPN-A', quantity: 5 });
    const r4 = bomLine({ refdes: 'R4', mpn: 'MPN-D', quantity: 4 });
    const after = draftRevision({ id: 'rev-2', bom: [r1After, r2, r4], firmwareTag: 'v1.0' });

    const diff = diffRevisions(before, after);
    expect(diff.bom.added).toEqual([r4]);
    expect(diff.bom.removed).toEqual([r3]);
    expect(diff.bom.changed).toHaveLength(1);
    expect(diff.bom.changed[0].refdes).toBe('R1');
    expect(diff.bom.changed[0].mpn).toBe('MPN-A');
    expect(diff.bom.changed[0].key).toBe(bomLineKey(r1));
    expect(diff.bom.changed[0].before).toEqual(r1);
    expect(diff.bom.changed[0].after).toEqual(r1After);
    expect(diff.bom.changed[0].fields).toEqual(['quantity']);
  });

  it('lists every differing field on a matched line, sorted', () => {
    const before = draftRevision({ bom: [bomLine({ quantity: 1, value: '10k', notes: 'old' })] });
    const after = draftRevision({
      id: 'rev-2',
      bom: [bomLine({ quantity: 2, value: '4k7', notes: 'new', manufacturer: 'Other' })],
    });
    const diff = diffRevisions(before, after);
    expect(diff.bom.added).toEqual([]);
    expect(diff.bom.removed).toEqual([]);
    expect(diff.bom.changed).toHaveLength(1);
    expect(diff.bom.changed[0].fields).toEqual(['manufacturer', 'notes', 'quantity', 'value']);
  });

  it('treats a refdes with a new mpn as removed + added, not changed', () => {
    const before = draftRevision({ bom: [r1] });
    const swapped = bomLine({ refdes: 'R1', mpn: 'MPN-Z', quantity: 1 });
    const diff = diffRevisions(before, draftRevision({ id: 'rev-2', bom: [swapped] }));
    expect(diff.bom.changed).toEqual([]);
    expect(diff.bom.removed).toEqual([r1]);
    expect(diff.bom.added).toEqual([swapped]);
  });

  it('identical BOMs diff to nothing', () => {
    const before = draftRevision({ bom: [r1, r2] });
    const after = draftRevision({ id: 'rev-2', bom: [bomLine({ refdes: 'R2', mpn: 'MPN-B', quantity: 2 }), { ...r1 }] });
    const diff = diffRevisions(before, after);
    expect(diff.bom).toEqual({ added: [], removed: [], changed: [] });
  });

  it('file hash-identity: same bytes under a new file id is neither added nor removed', () => {
    const before = draftRevision({ fileIds: ['file-old'] });
    const after = draftRevision({ id: 'rev-2', fileIds: ['file-new'] });
    const files: DesignFileRef[] = [
      fileRef({ id: 'file-old', name: 'gerbers-v1.zip', sha256: HASH_A }),
      fileRef({ id: 'file-new', name: 'gerbers-renamed.zip', sha256: HASH_A.toUpperCase() }),
    ];
    const diff = diffRevisions(before, after, files);
    expect(diff.files.added).toEqual([]);
    expect(diff.files.removed).toEqual([]);
  });

  it('different bytes are added/removed with their pinned hashes', () => {
    const before = draftRevision({ fileIds: ['file-1'] });
    const after = draftRevision({ id: 'rev-2', fileIds: ['file-2'] });
    const files: DesignFileRef[] = [
      fileRef({ id: 'file-1', sha256: HASH_A }),
      fileRef({ id: 'file-2', name: 'gerbers-v2.zip', sha256: HASH_B }),
    ];
    const diff = diffRevisions(before, after, files);
    expect(diff.files.added).toEqual([{ fileId: 'file-2', sha256: HASH_B }]);
    expect(diff.files.removed).toEqual([{ fileId: 'file-1', sha256: HASH_A }]);
  });

  it('without a file index, files match by id and sha256 is null', () => {
    const before = draftRevision({ fileIds: ['file-old'] });
    const after = draftRevision({ id: 'rev-2', fileIds: ['file-new'] });
    const diff = diffRevisions(before, after);
    expect(diff.files.added).toEqual([{ fileId: 'file-new', sha256: null }]);
    expect(diff.files.removed).toEqual([{ fileId: 'file-old', sha256: null }]);

    const sameIds = diffRevisions(before, draftRevision({ id: 'rev-2', fileIds: ['file-old'] }));
    expect(sameIds.files).toEqual({ added: [], removed: [] });
  });

  it('reports a firmwareTag change', () => {
    const before = draftRevision({ firmwareTag: 'v1.0' });
    const after = draftRevision({ id: 'rev-2', firmwareTag: 'v1.1' });
    expect(diffRevisions(before, after).firmwareTag).toEqual({
      before: 'v1.0',
      after: 'v1.1',
      changed: true,
    });
  });

  it('reports no firmwareTag change when equal, and null for absent tags', () => {
    const before = draftRevision({ firmwareTag: 'v1.0' });
    const same = draftRevision({ id: 'rev-2', firmwareTag: 'v1.0' });
    expect(diffRevisions(before, same).firmwareTag).toEqual({
      before: 'v1.0',
      after: 'v1.0',
      changed: false,
    });

    const untagged = draftRevision();
    const tagged = draftRevision({ id: 'rev-2', firmwareTag: 'v2.0' });
    expect(diffRevisions(untagged, tagged).firmwareTag).toEqual({
      before: null,
      after: 'v2.0',
      changed: true,
    });
    expect(diffRevisions(untagged, draftRevision({ id: 'rev-2' })).firmwareTag).toEqual({
      before: null,
      after: null,
      changed: false,
    });
  });
});

describe('evaluateTestRun', () => {
  it('passes when identity, evidence and every bounded measurement are in range', () => {
    const result = evaluateTestRun(validTestInput());
    expect(result.verdict).toBe('pass');
    expect(result.blockers).toEqual([]);
    expect(result.failures).toEqual([]);
    expect(result.gate).toEqual({ blockers: [] });
    expect(isGatePassing(result.gate)).toBe(true);
  });

  it('passes at the inclusive min/max boundaries', () => {
    const atMin = evaluateTestRun(
      validTestInput({ measurements: [{ name: 'vcc', value: 3.135, unit: 'V', min: 3.135, max: 3.465 }] }),
    );
    const atMax = evaluateTestRun(
      validTestInput({ measurements: [{ name: 'vcc', value: 3.465, unit: 'V', min: 3.135, max: 3.465 }] }),
    );
    expect(atMin.verdict).toBe('pass');
    expect(atMax.verdict).toBe('pass');
  });

  it('fails a measurement below min', () => {
    const result = evaluateTestRun(
      validTestInput({ measurements: [{ name: 'vcc_3v3', value: 2.9, unit: 'V', min: 3.135, max: 3.465 }] }),
    );
    expect(result.verdict).toBe('fail');
    expect(result.blockers).toEqual([]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].name).toBe('vcc_3v3');
    expect(result.failures[0].reason).toMatch(/below min/);
    expect(isGatePassing(result.gate)).toBe(true);
  });

  it('fails a measurement above max', () => {
    const result = evaluateTestRun(
      validTestInput({ measurements: [{ name: 'vcc_3v3', value: 3.9, unit: 'V', min: 3.135, max: 3.465 }] }),
    );
    expect(result.verdict).toBe('fail');
    expect(result.failures[0].reason).toMatch(/above max/);
  });

  it('a single out-of-range measurement fails the run even if others pass', () => {
    const result = evaluateTestRun(
      validTestInput({
        measurements: [
          { name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 },
          { name: 'temp', value: 120, unit: 'C', max: 85 },
        ],
      }),
    );
    expect(result.verdict).toBe('fail');
    expect(result.failures.map((f) => f.name)).toEqual(['temp']);
  });

  it('blocks a run with no evidence even when measurements are in range', () => {
    const result = evaluateTestRun(validTestInput({ evidenceFileIds: [] }));
    expect(result.verdict).toBe('blocked');
    expect(result.verdict).not.toBe('pass');
    expect(result.blockers.join('; ')).toMatch(/no evidence files attached/);
    expect(result.failures).toEqual([]);
    expect(result.gate.blockers).toEqual(result.blockers);
    expect(isGatePassing(result.gate)).toBe(false);
  });

  it('blocks a run with empty measurements', () => {
    const result = evaluateTestRun(validTestInput({ measurements: [] }));
    expect(result.verdict).toBe('blocked');
    expect(result.blockers).toContain('no measurements recorded');
    expect(result.failures).toEqual([]);
  });

  it('blocks a run where no measurement defines a min/max criterion', () => {
    const result = evaluateTestRun(
      validTestInput({ measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V' }] }),
    );
    expect(result.verdict).toBe('blocked');
    expect(result.blockers).toContain('no measurement defines a min/max pass criterion');
    expect(result.failures).toEqual([]);
  });

  it('blocks a run with a missing firmwareHash', () => {
    const empty = evaluateTestRun(validTestInput({ firmwareHash: '' }));
    expect(empty.verdict).toBe('blocked');
    expect(empty.blockers).toContain('firmwareHash is missing');

    const blank = evaluateTestRun(validTestInput({ firmwareHash: '   ' }));
    expect(blank.verdict).toBe('blocked');
    expect(blank.blockers).toContain('firmwareHash is missing');
  });

  it('blocks a run with a malformed firmwareHash', () => {
    const result = evaluateTestRun(validTestInput({ firmwareHash: 'deadbeef' }));
    expect(result.verdict).toBe('blocked');
    expect(result.blockers.join('; ')).toMatch(/firmwareHash is not a 64-char hex SHA-256 digest/);
  });

  it('auto-pass is impossible: a stored pass verdict is re-derived, never trusted', () => {
    const forgedRun: TestRun = {
      id: 'run-1',
      unitSerial: 'SN-001',
      revisionId: 'rev-1',
      firmwareHash: '',
      procedureId: 'proc-1',
      measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
      evidenceFileIds: [],
      verdict: 'pass',
    };
    expect(evaluateTestRun(forgedRun).verdict).toBe('blocked');
    const reEvaluated = withEvaluatedVerdict(forgedRun);
    expect(reEvaluated.verdict).toBe('blocked');
    expect(forgedRun.verdict).toBe('pass');

    const trimmed = withEvaluatedVerdict({ ...forgedRun, firmwareHash: FW_HASH, evidenceFileIds: ['file-evidence-1'] });
    expect(trimmed.verdict).toBe('pass');
  });

  it('blocks missing identity fields (unitSerial / revisionId / procedureId)', () => {
    const result = evaluateTestRun(validTestInput({ unitSerial: '', revisionId: ' ', procedureId: '' }));
    expect(result.verdict).toBe('blocked');
    expect(result.blockers).toEqual([
      'unitSerial is missing',
      'revisionId is missing',
      'procedureId is missing',
    ]);
  });

  it('blockers take precedence over failures (unjudgeable run is blocked, not fail)', () => {
    const result = evaluateTestRun(
      validTestInput({
        evidenceFileIds: [],
        measurements: [{ name: 'vcc_3v3', value: 1.0, unit: 'V', min: 3.135 }],
      }),
    );
    expect(result.verdict).toBe('blocked');
    expect(result.failures).toHaveLength(1);
  });

  it('never passes a non-finite measurement value', () => {
    const result = evaluateTestRun(
      validTestInput({ measurements: [{ name: 'vcc', value: Number.NaN, unit: 'V', min: 0, max: 5 }] }),
    );
    expect(result.verdict).not.toBe('pass');
    expect(result.failures[0].reason).toMatch(/not finite/);
  });
});

function makeBundle(): RecordBundle {
  return {
    version: 1,
    product: {
      id: 'prod-1',
      name: 'Widget Controller',
      description: 'Main controller board',
      createdAt: '2026-01-10T09:00:00.000Z',
      tags: ['controller', 'rev-a'],
    },
    items: [
      {
        id: 'item-1',
        productId: 'prod-1',
        mpn: 'RC0402FR-0710KL',
        manufacturer: 'Yageo',
        description: '10k 1% 0402',
        package: '0402',
        value: '10k',
      },
    ],
    files: [
      fileRef({ sourceTool: 'KiCad', sourceVersion: '8.0' }),
      fileRef({ id: 'file-2', name: 'enclosure.step', kind: 'step', sha256: HASH_B, sizeBytes: 98765 }),
    ],
    revisions: [
      {
        id: 'rev-1',
        productId: 'prod-1',
        name: 'Rev A',
        parentRevisionId: 'rev-0',
        fileIds: ['file-1', 'file-2'],
        bom: [
          bomLine(),
          bomLine({ refdes: 'C1', mpn: 'CL05A106MQ5NUNC', quantity: 2, value: '10u', doNotPopulate: false }),
          bomLine({ refdes: 'U1', mpn: 'STM32F401RET6', quantity: 1, value: 'STM32F401', notes: 'MCU' }),
        ],
        firmwareTag: 'v1.2.0',
        frozenAt: FROZEN_AT,
        hash: HASH_A,
      },
      {
        id: 'rev-2',
        productId: 'prod-1',
        name: 'Rev B (draft)',
        fileIds: [],
        bom: [],
        hash: '',
      },
    ],
    changes: [
      {
        id: 'chg-1',
        productId: 'prod-1',
        fromRevisionId: 'rev-0',
        toRevisionId: 'rev-1',
        title: 'Fix 3V3 rail ripple',
        description: 'Added bulk capacitance',
        author: 'engineer@example.com',
        createdAt: '2026-01-14T12:00:00.000Z',
      },
    ],
    builds: [
      {
        id: 'build-1',
        productId: 'prod-1',
        revisionId: 'rev-1',
        name: 'EVT build 1',
        quantity: 5,
        startedAt: '2026-01-20T08:00:00.000Z',
        completedAt: '2026-01-22T17:00:00.000Z',
        notes: 'Hand assembled',
      },
    ],
    units: [{ serial: 'SN-001', buildId: 'build-1', firmwareHash: FW_HASH, notes: 'golden unit' }],
    procedures: [
      {
        id: 'proc-1',
        productId: 'prod-1',
        name: 'Power-on smoke test',
        version: '1.0',
        steps: ['Apply 5V', 'Measure 3V3 rail'],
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
        measurements: [{ name: 'vcc_3v3', value: 3.31, unit: 'V', min: 3.135, max: 3.465 }],
        evidenceFileIds: ['file-1'],
        verdict: 'pass',
      },
    ],
  };
}

describe('serialize / deserialize', () => {
  it('round-trips a fully populated bundle with deep equality', () => {
    const bundle = makeBundle();
    const roundTripped = deserializeRecord(serializeRecord(bundle));
    expect(roundTripped).toEqual(bundle);
    expect(roundTripped).not.toBe(bundle);
  });

  it('round-trips through the serialize/deserialize aliases', () => {
    const bundle = makeBundle();
    expect(serialize(bundle)).toBe(serializeRecord(bundle));
    expect(deserialize(serialize(bundle))).toEqual(bundle);
  });

  it('serialization is byte-stable across a round trip (canonical output)', () => {
    const bundle = makeBundle();
    const once = serializeRecord(bundle);
    expect(serializeRecord(deserializeRecord(once))).toBe(once);
    expect(serializeRecord(bundle)).toBe(once);
  });

  it('preserves unknown extra fields at bundle and nested levels', () => {
    const bundle = makeBundle();
    const withExtras = {
      ...bundle,
      futureSection: { schema: 9, flags: ['x', 'y'], nested: { enabled: true } },
      product: { ...bundle.product, customSku: 'WGT-1000', ratings: { ip: 'IP54' } },
      revisions: [
        { ...bundle.revisions[0], approval: { by: 'qa@example.com', sig: HASH_B } },
        bundle.revisions[1],
      ],
    };
    const roundTripped = deserializeRecord(serializeRecord(withExtras as RecordBundle)) as typeof withExtras;
    expect(roundTripped).toEqual(withExtras);
    expect(roundTripped.futureSection).toEqual({ schema: 9, flags: ['x', 'y'], nested: { enabled: true } });
    expect(roundTripped.product.customSku).toBe('WGT-1000');
    expect(roundTripped.product.ratings).toEqual({ ip: 'IP54' });
    expect((roundTripped.revisions[0] as unknown as Record<string, unknown>)['approval']).toEqual({
      by: 'qa@example.com',
      sig: HASH_B,
    });
  });

  it('deserialize preserves unknown fields present only in the JSON text', () => {
    const parsed = JSON.parse(serializeRecord(makeBundle())) as Record<string, unknown>;
    parsed['futureField'] = { anything: [1, 'two', { three: null }] };
    (parsed['product'] as Record<string, unknown>)['unseenByThisVersion'] = 42;
    const restored = deserializeRecord(JSON.stringify(parsed)) as RecordBundle &
      Record<string, unknown>;
    expect(restored['futureField']).toEqual({ anything: [1, 'two', { three: null }] });
    expect((restored.product as unknown as Record<string, unknown>)['unseenByThisVersion']).toBe(42);
    expect(restored).toEqual(parsed);
  });

  it('malformed JSON throws RecordValidationError with blockers', () => {
    for (const malformed of ['{ not json', '', '{"version":1,}', 'undefined']) {
      let caught: unknown;
      try {
        deserializeRecord(malformed);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(RecordValidationError);
      expect((caught as RecordValidationError).blockers).toEqual(['input is not valid JSON']);
      expect((caught as RecordValidationError).code).toBe('validation');
    }
    expect(() => deserializeRecord('{ nope')).toThrow(RecordValidationError);
  });

  it('valid JSON that is not a valid bundle throws with every blocker', () => {
    let caught: unknown;
    try {
      deserializeRecord(JSON.stringify({ version: 2, product: { name: 3 } }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RecordValidationError);
    const { blockers } = caught as RecordValidationError;
    expect(blockers.join('\n')).toMatch(/bundle\.version must be 1/);
    expect(blockers.length).toBeGreaterThan(1);
  });

  it('serialize rejects an invalid bundle instead of emitting data', () => {
    const bundle = makeBundle();
    const invalid = { ...bundle, files: [fileRef({ sha256: '', sizeBytes: -1 })] };
    let caught: unknown;
    try {
      serializeRecord(invalid);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RecordValidationError);
    const { blockers } = caught as RecordValidationError;
    expect(blockers.join('\n')).toMatch(/files\[0\]\.sha256 must not be empty/);
    expect(blockers.join('\n')).toMatch(/files\[0\]\.sizeBytes must not be negative/);
  });

  it('round-trips an empty-collections bundle', () => {
    const empty: RecordBundle = {
      version: 1,
      product: { id: 'prod-empty', name: 'Empty', createdAt: '2026-01-01T00:00:00.000Z' },
      items: [],
      files: [],
      revisions: [],
      changes: [],
      builds: [],
      units: [],
      procedures: [],
      testRuns: [],
    };
    expect(deserializeRecord(serializeRecord(empty))).toEqual(empty);
  });

  it('a frozen revision result survives a bundle round trip', async () => {
    const frozen = await freezeRevision(draftRevision({ firmwareTag: 'v1.2.0' }), [fileRef()], FROZEN_AT);
    const bundle = { ...makeBundle(), revisions: [frozen] };
    const roundTripped = deserializeRecord(serializeRecord(bundle));
    expect(roundTripped.revisions[0]).toEqual(JSON.parse(JSON.stringify(frozen)) as Revision);
    expect(roundTripped.revisions[0].hash).toBe(frozen.hash);
    expect(roundTripped.revisions[0].frozenAt).toBe(FROZEN_AT);
  });
});
