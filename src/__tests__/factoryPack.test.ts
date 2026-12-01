import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../record/canonical';
import { freezeRevision } from '../record/revision';
import { evaluateTestRun } from '../record/testRun';
import type { BomLine, DesignFileKind, DesignFileRef, Revision, TestRun } from '../record/types';
import { evaluateFactoryPack } from '../release/factoryPack';
import type { FactoryPackInput } from '../release/factoryPack';

/** Valid 64-char hex firmware digest, as in recordSpine.test.ts. */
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

/** A DesignFileRef pinned by the real SHA-256 of its (synthetic) contents. */
async function designFile(
  id: string,
  name: string,
  kind: DesignFileKind,
  contents: string,
  sizeBytes: number,
): Promise<DesignFileRef> {
  return { id, name, kind, sha256: await sha256Hex(contents), sizeBytes };
}

/** The three files a default factory pack requires. */
async function standardFiles(): Promise<DesignFileRef[]> {
  return [
    await designFile('file-gerber', 'gerbers.zip', 'gerber-zip', 'gerber-bytes-v1', 2048),
    await designFile('file-bom', 'bom.csv', 'bom-csv', 'refdes,mpn,quantity\nR1,RC0402,1', 128),
    await designFile('file-cpl', 'cpl.csv', 'cpl-csv', 'refdes,x,y\nR1,1.0,2.0', 96),
  ];
}

function draftFor(files: readonly DesignFileRef[], overrides: Partial<Revision> = {}): Revision {
  return {
    id: 'rev-1',
    productId: 'prod-1',
    name: 'Rev A',
    fileIds: files.map((file) => file.id),
    bom: [bomLine(), bomLine({ refdes: 'C1', mpn: 'CL05A106', value: '10u' })],
    firmwareTag: 'fw-v1.0.0',
    hash: '',
    ...overrides,
  };
}

function passingRun(overrides: Partial<TestRun> = {}): TestRun {
  return {
    id: 'run-1',
    unitSerial: 'SN-001',
    revisionId: 'rev-1',
    firmwareHash: FW_HASH,
    procedureId: 'proc-1',
    measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
    evidenceFileIds: ['file-gerber'],
    verdict: 'pass',
    ...overrides,
  };
}

/** A fully valid pack input: really frozen revision + files + one passing run. */
async function happyInput(): Promise<FactoryPackInput> {
  const files = await standardFiles();
  const revision = await freezeRevision(draftFor(files), files, FROZEN_AT);
  return { revision, files, testRuns: [passingRun()] };
}

describe('evaluateFactoryPack', () => {
  it('happy path: frozen revision + required files + passing run releases with a stable hash', async () => {
    const input = await happyInput();
    const result = await evaluateFactoryPack(input);

    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.manifest).not.toBeNull();
    const manifest = result.manifest;
    if (manifest === null) throw new Error('unreachable: manifest asserted non-null above');

    expect(manifest.productId).toBe('prod-1');
    expect(manifest.revisionId).toBe('rev-1');
    expect(manifest.revisionHash).toBe(input.revision.hash);
    expect(manifest.bomLineCount).toBe(2);
    expect(manifest.firmwareTag).toBe('fw-v1.0.0');
    expect(manifest.testRunCount).toBe(1);
    // Files are sorted by name regardless of input order.
    expect(manifest.files.map((file) => file.name)).toEqual(['bom.csv', 'cpl.csv', 'gerbers.zip']);
    expect(manifest.files.map((file) => file.kind)).toEqual(['bom-csv', 'cpl-csv', 'gerber-zip']);
    for (const file of manifest.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.sizeBytes).toBeGreaterThan(0);
    }

    // manifestHash is the real SHA-256 of the canonical manifest-without-hash.
    expect(manifest.manifestHash).toMatch(/^[0-9a-f]{64}$/);
    const core: Record<string, unknown> = { ...manifest };
    delete core.manifestHash;
    await expect(sha256Hex(canonicalJson(core))).resolves.toBe(manifest.manifestHash);

    // Deterministic: re-evaluating with shuffled file order gives the same hash.
    const shuffled = await evaluateFactoryPack({ ...input, files: [...input.files].reverse() });
    expect(shuffled.ok).toBe(true);
    expect(shuffled.manifest?.manifestHash).toBe(manifest.manifestHash);
  });

  it('blocks an unfrozen draft revision', async () => {
    const files = await standardFiles();
    const draft = draftFor(files);
    expect(draft.hash).toBe('');
    expect(draft.frozenAt).toBeUndefined();

    const result = await evaluateFactoryPack({ revision: draft, files, testRuns: [passingRun()] });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(result.blockers.some((blocker) => blocker.startsWith('revision-not-frozen'))).toBe(true);
    // An unfrozen revision is reported as unfrozen, not as a hash mismatch.
    expect(result.blockers).not.toContain('hash-mismatch');
  });

  it('blocks a tampered BOM after freeze with hash-mismatch', async () => {
    const input = await happyInput();
    const tampered: Revision = {
      ...input.revision,
      bom: [{ ...input.revision.bom[0], quantity: 99 }, input.revision.bom[1]],
    };
    // The stored hash and frozenAt are untouched; only the BOM changed.
    expect(tampered.hash).toBe(input.revision.hash);
    expect(tampered.frozenAt).toBe(FROZEN_AT);

    const result = await evaluateFactoryPack({ ...input, revision: tampered });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(result.blockers).toContain('hash-mismatch');
  });

  it('blocks when a required file kind is missing', async () => {
    const allFiles = await standardFiles();
    const files = allFiles.filter((file) => file.kind !== 'cpl-csv');
    const revision = await freezeRevision(draftFor(files), files, FROZEN_AT);

    const result = await evaluateFactoryPack({ revision, files, testRuns: [passingRun()] });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(result.blockers).toContain('missing-required-kind: cpl-csv');
    // The revision itself is otherwise valid: no hash failure is reported.
    expect(result.blockers).not.toContain('hash-mismatch');
  });

  it('blocks when a test run for this revision fails', async () => {
    const input = await happyInput();
    const failingRun = passingRun({
      measurements: [{ name: 'vcc_3v3', value: 3.6, unit: 'V', min: 3.135, max: 3.465 }],
      verdict: 'fail',
    });
    expect(evaluateTestRun(failingRun).verdict).toBe('fail');

    const result = await evaluateFactoryPack({ ...input, testRuns: [failingRun] });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(
      result.blockers.some(
        (blocker) => blocker.startsWith('test-run-not-pass') && blocker.includes('"fail"'),
      ),
    ).toBe(true);
  });

  it("blocks a stored 'pass' verdict that lies (no evidence attached)", async () => {
    const input = await happyInput();
    const lyingRun = passingRun({ evidenceFileIds: [], verdict: 'pass' });
    // Re-derivation never trusts the stored verdict: no evidence cannot pass.
    expect(lyingRun.verdict).toBe('pass');
    expect(evaluateTestRun(lyingRun).verdict).toBe('blocked');

    const result = await evaluateFactoryPack({ ...input, testRuns: [lyingRun] });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(
      result.blockers.some(
        (blocker) => blocker.startsWith('test-run-not-pass') && blocker.includes('"blocked"'),
      ),
    ).toBe(true);
  });

  it('blocks with no-test-evidence when only other revisions have runs', async () => {
    const input = await happyInput();
    const otherRevisionRun = passingRun({ id: 'run-other', revisionId: 'rev-other' });

    const result = await evaluateFactoryPack({ ...input, testRuns: [otherRevisionRun] });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(result.blockers).toContain('no-test-evidence');
  });

  it('blocks when a pinned fileId has no DesignFileRef', async () => {
    const input = await happyInput();
    const files = input.files.filter((file) => file.id !== 'file-cpl');

    const result = await evaluateFactoryPack({ ...input, files });
    expect(result.ok).toBe(false);
    expect(result.manifest).toBeNull();
    expect(result.blockers.some((blocker) => blocker.startsWith('unresolved-file'))).toBe(true);
    expect(result.blockers.join('\n')).toContain('file-cpl');
  });
});
