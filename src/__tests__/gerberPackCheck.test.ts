import { describe, it, expect } from 'vitest';
import { checkGerberPack } from '../checks/index';
import { checkGerberPack as direct } from '../checks/gerberPack';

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

const codes = (r: ReturnType<typeof checkGerberPack>) => r.blockers.map((b) => b.code);

describe('checkGerberPack', () => {
  it('re-exports the same function from index', () => {
    expect(direct).toBe(checkGerberPack);
  });

  it('complete KiCad 2-layer set is ok', () => {
    const r = checkGerberPack(COMPLETE_2L);
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
    expect(r.found).toMatchObject({
      copperTop: true, copperBottom: true, innerLayers: 0,
      solderMaskTop: true, solderMaskBottom: true,
      silkTop: true, outline: true, drill: true, pasteTop: true, unknown: 0,
    });
    expect(checkGerberPack(COMPLETE_2L, { layers: 2 }).ok).toBe(true);
  });

  it('extension-only Protel set is ok', () => {
    const r = checkGerberPack(['a.gtl', 'a.gbl', 'a.gts', 'a.gbs', 'a.gko', 'a.drl']);
    expect(r.ok).toBe(true);
    expect(r.found.outline).toBe(true);
  });

  it('empty list is blocked, never a vacuous pass', () => {
    const r = checkGerberPack([]);
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual([
      'MISSING_COPPER_BOTTOM', 'MISSING_COPPER_TOP', 'MISSING_DRILL',
      'MISSING_OUTLINE', 'MISSING_SOLDER_MASK_BOTTOM', 'MISSING_SOLDER_MASK_TOP',
    ]);
    expect(r.found.unknown).toBe(0);
  });

  it.each([
    ['board-F_Cu.gtl', 'MISSING_COPPER_TOP'],
    ['board-B_Cu.gbl', 'MISSING_COPPER_BOTTOM'],
    ['board-F_Mask.gts', 'MISSING_SOLDER_MASK_TOP'],
    ['board-B_Mask.gbs', 'MISSING_SOLDER_MASK_BOTTOM'],
    ['board-Edge_Cuts.gm1', 'MISSING_OUTLINE'],
    ['board-PTH.drl', 'MISSING_DRILL'],
  ])('missing %s is blocked individually', (file, code) => {
    const r = checkGerberPack(COMPLETE_2L.filter((f) => f !== file));
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual([code]);
  });

  it('silk and paste are reported but not required', () => {
    const r = checkGerberPack(COMPLETE_2L.filter((f) => !/Silkscreen|Paste/.test(f)));
    expect(r.ok).toBe(true);
    expect(r.found.silkTop).toBe(false);
    expect(r.found.pasteTop).toBe(false);
  });

  it('4-layer with In1/In2 is ok at layers=4', () => {
    const files = [...COMPLETE_2L, 'board-In1_Cu.g1', 'board-In2_Cu.g2'];
    const r = checkGerberPack(files, { layers: 4 });
    expect(r.ok).toBe(true);
    expect(r.found.innerLayers).toBe(2);
    expect(checkGerberPack(files).ok).toBe(true); // no layers claim, no mismatch
  });

  it('4-layer claim with missing In2 is blocked', () => {
    const r = checkGerberPack([...COMPLETE_2L, 'board-In1_Cu.g1'], { layers: 4 });
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(['INNER_LAYER_MISMATCH']);
    expect(r.found.innerLayers).toBe(1);
    expect(r.blockers[0].message).toContain('Expected 2');
  });

  it('2-layer claim with a stray inner layer mismatches; invalid layers blocked', () => {
    expect(codes(checkGerberPack([...COMPLETE_2L, 'board-In1_Cu.g1'], { layers: 2 })))
      .toEqual(['INNER_LAYER_MISMATCH']);
    expect(codes(checkGerberPack(COMPLETE_2L, { layers: 3 }))).toEqual(['INVALID_LAYER_COUNT']);
    expect(codes(checkGerberPack(COMPLETE_2L, { layers: 0 }))).toEqual(['INVALID_LAYER_COUNT']);
  });

  it('suffix variants: .gbr names, F.SilkS, B_Paste, case-insensitivity, paths', () => {
    const r = checkGerberPack([
      'fab/board-F_Cu.gbr',
      'fab\\board-B.Cu.gbr',
      'board-F.Mask.gbr',
      'board-B_Mask.GBR',
      'board-F.SilkS.gto',
      'board-B_Silkscreen.gbo',
      'board-Edge.Cuts.gbr',
      'board-f_paste.gbr',
      'board-B_Paste.gbr',
      'board.drl',
    ]);
    expect(r.ok).toBe(true);
    expect(r.found).toMatchObject({ silkTop: true, silkBottom: true, pasteTop: true, pasteBottom: true, unknown: 0 });
  });

  it('generic/extensionless/unknown files are counted, never assumed as layers', () => {
    const r = checkGerberPack([...COMPLETE_2L, 'README', 'board.gbr', 'notes.txt', 'board.gbrjob']);
    expect(r.ok).toBe(true);
    expect(r.found.unknown).toBe(4);
    const only = checkGerberPack(['mystery.gbr', 'noext']);
    expect(only.ok).toBe(false);
    expect(only.found.unknown).toBe(2);
    expect(only.found.copperTop).toBe(false);
  });

  it('duplicate inner files count once; In30 valid, In31 unknown', () => {
    const r = checkGerberPack([...COMPLETE_2L, 'b-In1_Cu.g1', 'b-In1_Cu.gbr', 'b-In30_Cu.g30', 'b-In31_Cu.gbr']);
    expect(r.found.innerLayers).toBe(2);
    expect(r.found.unknown).toBe(1);
  });

  it('blockers are deterministically sorted regardless of input order', () => {
    const a = checkGerberPack(['x.drl']);
    const b = checkGerberPack(['x.drl', 'junk']);
    expect(codes(a)).toEqual([...codes(a)].sort());
    expect(codes(b)).toEqual(codes(a));
    expect(a.ok).toBe(false);
  });
});
