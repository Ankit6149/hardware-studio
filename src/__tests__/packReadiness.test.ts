import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../record/canonical';
import { freezeRevision } from '../record/revision';
import type { BomLine, DesignFileKind, DesignFileRef, Revision, TestRun } from '../record/types';
import { evaluateFactoryPack } from '../release/factoryPack';
import { evaluatePackReadiness } from '../release/packReadiness';

const FW_HASH = '0123456789abcdef'.repeat(4);
const FROZEN_AT = '2026-01-15T10:30:00.000Z';

/** Complete KiCad 2-layer Gerber set (see gerberPackCheck.test.ts). */
const COMPLETE_2L = [
  'board-F_Cu.gtl',
  'board-B_Cu.gbl',
  'board-F_Mask.gts',
  'board-B_Mask.gbs',
  'board-F_Silkscreen.gto',
  'board-Edge_Cuts.gm1',
  'board-F_Paste.gtp',
  'board-PTH.drl',
];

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

function draftFor(files: readonly DesignFileRef[]): Revision {
  return {
    id: 'rev-1',
    productId: 'prod-1',
    name: 'Rev A',
    fileIds: files.map((file) => file.id),
    bom: [bomLine(), bomLine({ refdes: 'C1', mpn: 'CL05A106', value: '10u' })],
    firmwareTag: 'fw-v1.0.0',
    hash: '',
  };
}

function passingRun(): TestRun {
  return {
    id: 'run-1',
    unitSerial: 'SN-001',
    revisionId: 'rev-1',
    firmwareHash: FW_HASH,
    procedureId: 'proc-1',
    measurements: [{ name: 'vcc_3v3', value: 3.3, unit: 'V', min: 3.135, max: 3.465 }],
    evidenceFileIds: ['file-gerber'],
    verdict: 'pass',
  };
}

/** Frozen revision + required files + one passing run (factory gate passes). */
async function factoryOkInput() {
  const files = await standardFiles();
  const revision = await freezeRevision(draftFor(files), files, FROZEN_AT);
  return { revision, files, testRuns: [passingRun()] };
}

describe('evaluatePackReadiness', () => {
  it('all-good: frozen rev + kinds + passing run + full gerber names is ok', async () => {
    const input = await factoryOkInput();
    const result = await evaluatePackReadiness({ ...input, gerberNames: COMPLETE_2L, layers: 2 });

    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.factory.ok).toBe(true);
    expect(result.factory.manifest).not.toBeNull();
    expect(result.gerber).not.toBeNull();
    expect(result.gerber?.ok).toBe(true);
    expect(result.gerber?.found).toMatchObject({ outline: true, drill: true, innerLayers: 0 });
  });

  it('factory-ok but gerber missing outline is blocked with a gerber: blocker', async () => {
    const input = await factoryOkInput();
    const noOutline = COMPLETE_2L.filter((name) => name !== 'board-Edge_Cuts.gm1');
    const result = await evaluatePackReadiness({ ...input, gerberNames: noOutline });

    expect(result.factory.ok).toBe(true);
    expect(result.gerber?.ok).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual([
      'gerber: MISSING_OUTLINE: Missing board outline (e.g. *-Edge_Cuts.gbr or *.gm1/*.gko).',
    ]);
  });

  it('gerberNames omitted with a pinned gerber-zip fails closed (zip wording, gerber null)', async () => {
    const input = await factoryOkInput();
    // standardFiles pins a 'gerber-zip', so the factory gate alone passes...
    expect((await evaluateFactoryPack(input)).ok).toBe(true);

    const result = await evaluatePackReadiness(input);
    expect(result.factory.ok).toBe(true);
    // ...but readiness must not: the zip contents were never listed.
    expect(result.gerber).toBeNull();
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual([
      'gerber: pinned gerber-zip contents not listed; cannot verify layers',
    ]);
  });

  it('gerberNames omitted without a pinned gerber-zip uses the unverified wording', async () => {
    const allFiles = await standardFiles();
    const files = allFiles.filter((file) => file.kind !== 'gerber-zip');
    const revision = await freezeRevision(draftFor(files), files, FROZEN_AT);

    const result = await evaluatePackReadiness({ revision, files, testRuns: [passingRun()] });
    expect(result.gerber).toBeNull();
    expect(result.ok).toBe(false);
    // Factory blockers come first (missing required kind), gerber last.
    expect(result.blockers).toEqual([
      'factory: missing-required-kind: gerber-zip',
      'gerber: gerber file list not provided - fab completeness unverified',
    ]);
  });

  it('explicit gerberNames: [] is checked, not treated as omitted', async () => {
    const input = await factoryOkInput();
    const result = await evaluatePackReadiness({ ...input, gerberNames: [] });

    expect(result.gerber).not.toBeNull();
    expect(result.gerber?.ok).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.blockers.join('\n')).not.toContain('unverified');
    expect(result.blockers.join('\n')).not.toContain('contents not listed');
    // Empty list is never a vacuous pass: every required layer is missing.
    if (result.gerber === null) throw new Error('unreachable: gerber asserted non-null above');
    expect(result.blockers).toHaveLength(result.gerber.blockers.length);
    expect(result.blockers.every((blocker) => blocker.startsWith('gerber: MISSING_'))).toBe(true);
  });

  it('tampered BOM after freeze stays blocked even with a complete gerber pack', async () => {
    const input = await factoryOkInput();
    const tampered: Revision = {
      ...input.revision,
      bom: [{ ...input.revision.bom[0], quantity: 99 }, input.revision.bom[1]],
    };
    expect(tampered.hash).toBe(input.revision.hash);

    const result = await evaluatePackReadiness({
      ...input,
      revision: tampered,
      gerberNames: COMPLETE_2L,
    });
    expect(result.gerber?.ok).toBe(true);
    expect(result.factory.ok).toBe(false);
    expect(result.factory.manifest).toBeNull();
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain('factory: hash-mismatch');
  });

  it('layers is forwarded to the gerber check (inner-layer mismatch blocks)', async () => {
    const input = await factoryOkInput();
    const result = await evaluatePackReadiness({
      ...input,
      gerberNames: [...COMPLETE_2L, 'board-In1_Cu.g1'],
      layers: 4,
    });

    expect(result.factory.ok).toBe(true);
    expect(result.gerber?.found.innerLayers).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.blockers.some((blocker) => blocker.startsWith('gerber: INNER_LAYER_MISMATCH'))).toBe(true);
  });

  it('blocker order is deterministic: factory first, then gerber sorted by code', async () => {
    const input = await factoryOkInput();
    const tampered: Revision = {
      ...input.revision,
      bom: [{ ...input.revision.bom[0], quantity: 99 }, input.revision.bom[1]],
    };
    const partial = ['board-PTH.drl', 'board-F_Cu.gtl'];

    const a = await evaluatePackReadiness({ ...input, revision: tampered, gerberNames: partial });
    const b = await evaluatePackReadiness({
      ...input,
      revision: tampered,
      gerberNames: [...partial].reverse(),
    });
    expect(b.blockers).toEqual(a.blockers);
    expect(a.blockers[0]).toBe('factory: hash-mismatch');
    const gerberCodes = a.blockers.slice(1).map((blocker) => blocker.split(': ')[1]);
    expect(gerberCodes).toEqual([...gerberCodes].sort());
  });
});
