import { describe, expect, it } from 'vitest';
import { parseBomCsv } from '../import/bom';
import {
  bomToRecordLines,
  buildDraftRevision,
  designFileKindFor,
  filesToDesignFileRefs,
} from '../import/toRecord';
import type { ToRecordFileInput } from '../import/toRecord';
import { isSha256Hex } from '../record/canonical';
import { freezeRevision, isFrozenRevision } from '../record/revision';

// --- Fixtures ---------------------------------------------------------------

/** sha256('abc') — FIPS 180-4 example vector. */
const SHA256_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

const BOM_WITH_MPN = [
  '"Reference";"Value";"Footprint";"Qty";"ManufacturerPart";"Manufacturer";"Description"',
  '"R1,R2,R3";"10k";"Resistor_SMD:R_0603_1608Metric";"3";"RC0603FR-0710KL";"Yageo";"Chip resistor"',
  '"C1";"100nF";"Capacitor_SMD:C_0603_1608Metric";"1";"CL10B104KB8NNNC";"Samsung";""',
].join('\n');

const BOM_MISSING_MPN = [
  'Reference,Qty,MPN,Description',
  'R1,1,,orphan resistor with no part number',
  'C1,1,GRM188R71H104KA93D,100nF MLCC',
].join('\n');

const GERBER_FILE: ToRecordFileInput = {
  id: 'file-gerbers',
  name: 'board-gerbers.zip',
  sha256: SHA256_ABC,
  sizeBytes: 20480,
  sourceTool: 'KiCad',
};

const STEP_FILE: ToRecordFileInput = {
  id: 'file-step',
  name: 'enclosure.step',
  sha256: HASH_A,
  sizeBytes: 4096,
};

// --- BOM mapping --------------------------------------------------------------

describe('bomToRecordLines', () => {
  it('maps one record line per imported line, keeping the raw grouped refdes string', () => {
    const bom = parseBomCsv(BOM_WITH_MPN);
    expect(bom.ok).toBe(true);

    const { lines, blockers } = bomToRecordLines(bom);
    expect(blockers).toEqual([]);
    expect(lines).toHaveLength(2);
    // refdes is the raw grouped string exactly as written — not expanded,
    // not re-joined.
    expect(lines[0].refdes).toBe('R1,R2,R3');
    expect(lines[0].mpn).toBe('RC0603FR-0710KL');
    expect(lines[0].quantity).toBe(3);
    expect(lines[0].manufacturer).toBe('Yageo');
    expect(lines[0].value).toBe('10k');
    // Import `footprint` lands on the record `package` field.
    expect(lines[0].package).toBe('Resistor_SMD:R_0603_1608Metric');
    expect(lines[0].description).toBe('Chip resistor');
    expect(lines[1].refdes).toBe('C1');
    // Absent import fields stay absent — nothing is invented.
    expect(lines[1].description).toBeUndefined();
  });

  it('excludes lines with a missing MPN and names them in blockers (never a blank mpn)', () => {
    const bom = parseBomCsv(BOM_MISSING_MPN);
    expect(bom.ok).toBe(true);
    expect(bom.bomLines).toHaveLength(2);

    const { lines, blockers } = bomToRecordLines(bom);
    expect(lines).toHaveLength(1);
    expect(lines[0].refdes).toBe('C1');
    expect(lines[0].mpn).toBe('GRM188R71H104KA93D');
    expect(lines.every((line) => line.mpn !== '')).toBe(true);
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toContain('R1');
    expect(blockers[0]).toContain('missing MPN');
    expect(blockers[0]).toContain('excluded');
  });
});

// --- File mapping ---------------------------------------------------------------

describe('designFileKindFor', () => {
  it('maps file names to record DesignFileKinds', () => {
    expect(designFileKindFor('board-gerbers.zip')).toBe('gerber-zip');
    expect(designFileKindFor('board.drl')).toBe('drill');
    expect(designFileKindFor('board.xln')).toBe('drill');
    expect(designFileKindFor('enclosure.step')).toBe('step');
    expect(designFileKindFor('enclosure.stp')).toBe('step');
    expect(designFileKindFor('model.glb')).toBe('glb');
    expect(designFileKindFor('model.gltf')).toBe('glb');
    expect(designFileKindFor('board-bom.csv')).toBe('bom-csv');
    expect(designFileKindFor('BOM.csv')).toBe('bom-csv');
    expect(designFileKindFor('board-pos.csv')).toBe('cpl-csv');
    expect(designFileKindFor('board_cpl.csv')).toBe('cpl-csv');
    expect(designFileKindFor('firmware.bin')).toBe('firmware-bin');
    expect(designFileKindFor('firmware.hex')).toBe('firmware-bin');
    // A loose gerber layer is not a gerber zip — never mislabelled.
    expect(designFileKindFor('board-F_Cu.gtl')).toBe('other');
    expect(designFileKindFor('measurements.csv')).toBe('other');
    expect(designFileKindFor('notes.txt')).toBe('other');
  });
});

describe('filesToDesignFileRefs', () => {
  it('maps valid files and lowercases the digest', () => {
    const { refs, blockers } = filesToDesignFileRefs([
      GERBER_FILE,
      { ...STEP_FILE, sha256: HASH_A.toUpperCase() },
    ]);
    expect(blockers).toEqual([]);
    expect(refs).toHaveLength(2);
    expect(refs[0]).toEqual({
      id: 'file-gerbers',
      name: 'board-gerbers.zip',
      kind: 'gerber-zip',
      sha256: SHA256_ABC,
      sizeBytes: 20480,
      sourceTool: 'KiCad',
    });
    expect(refs[1].kind).toBe('step');
    expect(refs[1].sha256).toBe(HASH_A);
  });

  it('excludes files whose sha256 is not a 64-char hex digest and names them in blockers', () => {
    const { refs, blockers } = filesToDesignFileRefs([
      GERBER_FILE,
      { id: 'file-bad', name: 'board-pos.csv', sha256: 'not-a-hash', sizeBytes: 128 },
      { id: 'file-short', name: 'fw.bin', sha256: 'abc123', sizeBytes: 64 },
    ]);
    expect(refs.map((ref) => ref.id)).toEqual(['file-gerbers']);
    expect(blockers).toHaveLength(2);
    expect(blockers[0]).toContain('file-bad');
    expect(blockers[0]).toContain('board-pos.csv');
    expect(blockers[0]).toContain('64-char hex');
    expect(blockers[1]).toContain('file-short');
  });
});

// --- Draft revision + real freeze integration ------------------------------------

describe('buildDraftRevision', () => {
  it('builds a draft (hash empty, unfrozen) that real freezeRevision freezes', async () => {
    const bom = parseBomCsv(BOM_WITH_MPN);
    const files = [GERBER_FILE, STEP_FILE];

    const { revision, blockers } = buildDraftRevision({
      id: 'rev-1',
      productId: 'prod-1',
      name: 'Rev A',
      bomResult: bom,
      files,
      firmwareTag: 'v1.0.0',
    });
    expect(blockers).toEqual([]);
    expect(revision).not.toBeNull();
    if (revision === null) throw new Error('draft revision was refused');
    expect(revision.hash).toBe('');
    expect(revision.frozenAt).toBeUndefined();
    expect(isFrozenRevision(revision)).toBe(false);
    expect(revision.fileIds).toEqual(['file-gerbers', 'file-step']);
    expect(revision.bom).toHaveLength(2);
    expect(revision.firmwareTag).toBe('v1.0.0');

    // Freeze through the real record gate, pinning the mapped file hashes.
    const { refs } = filesToDesignFileRefs(files);
    const frozen = await freezeRevision(revision, refs, '2026-01-15T10:30:00.000Z');
    expect(isSha256Hex(frozen.hash)).toBe(true);
    expect(frozen.hash).not.toBe('');
    expect(frozen.frozenAt).toBe('2026-01-15T10:30:00.000Z');
    expect(isFrozenRevision(frozen)).toBe(true);
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(frozen.bom.map((line) => line.refdes)).toEqual(['R1,R2,R3', 'C1']);
    expect(frozen.bom.map((line) => line.mpn)).toEqual(['RC0603FR-0710KL', 'CL10B104KB8NNNC']);
  });

  it('keeps the draft freezeable when a no-MPN line and a bad-hash file are excluded', async () => {
    const bom = parseBomCsv(BOM_MISSING_MPN);
    const files: ToRecordFileInput[] = [
      { id: 'file-bom', name: 'board-bom.csv', sha256: HASH_B, sizeBytes: 512 },
      { id: 'file-bad', name: 'board-pos.csv', sha256: 'deadbeef', sizeBytes: 128 },
    ];

    const { revision, blockers } = buildDraftRevision({
      id: 'rev-2',
      productId: 'prod-1',
      name: 'Rev B',
      bomResult: bom,
      files,
    });
    expect(revision).not.toBeNull();
    if (revision === null) throw new Error('draft revision was refused');
    expect(blockers).toHaveLength(2);
    expect(blockers.some((b) => b.includes('R1') && b.includes('missing MPN'))).toBe(true);
    expect(blockers.some((b) => b.includes('file-bad'))).toBe(true);
    expect(revision.bom.map((line) => line.refdes)).toEqual(['C1']);
    expect(revision.fileIds).toEqual(['file-bom']);

    const { refs } = filesToDesignFileRefs(files);
    const frozen = await freezeRevision(revision, refs);
    expect(isSha256Hex(frozen.hash)).toBe(true);
  });

  it('refuses (revision null) when the BOM import failed', () => {
    const bom = parseBomCsv('Value,Footprint\n10k,0603\n');
    expect(bom.ok).toBe(false);

    const { revision, blockers } = buildDraftRevision({
      id: 'rev-3',
      productId: 'prod-1',
      name: 'Rev C',
      bomResult: bom,
      files: [GERBER_FILE],
    });
    expect(revision).toBeNull();
    expect(blockers.length).toBeGreaterThan(0);
    expect(blockers.some((b) => b.includes('missing-required-column'))).toBe(true);
  });
});
