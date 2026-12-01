import { describe, expect, it } from 'vitest';
import {
  expandRefdes,
  isRevisionDiffEmpty,
  startChange,
  summarizeChange,
  validateChangeForFreeze,
} from '../record/change';
import { RecordSpineError, RecordValidationError } from '../record/errors';
import { freezeRevision, isFrozenRevision } from '../record/revision';
import { isGatePassing } from '../record/types';
import type { BomLine, Change, DesignFileRef, Revision } from '../record/types';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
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
  return { id: 'file-1', name: 'gerbers.zip', kind: 'gerber-zip', sha256: HASH_A, sizeBytes: 1234, ...overrides };
}

function draftRevision(overrides: Partial<Revision> = {}): Revision {
  return {
    id: 'rev-1',
    productId: 'prod-1',
    name: 'Rev A',
    fileIds: ['file-1'],
    bom: [bomLine(), bomLine({ refdes: 'C1,C2', mpn: 'CL05A106', value: '10u', quantity: 2 })],
    hash: '',
    ...overrides,
  };
}

/** A revision that is frozen both by stamp/hash and by Object.freeze. */
function frozenParent(overrides: Partial<Revision> = {}): Revision {
  const revision = draftRevision({ frozenAt: FROZEN_AT, hash: HASH_A, ...overrides });
  for (const line of revision.bom) Object.freeze(line);
  Object.freeze(revision.bom);
  Object.freeze(revision.fileIds);
  Object.freeze(revision);
  return revision;
}

function makeChange(overrides: Partial<Change> = {}): Change {
  return {
    id: 'chg-1',
    productId: 'prod-1',
    fromRevisionId: 'rev-1',
    title: 'ECO-1: swap R1 value',
    createdAt: '2026-01-16T09:00:00.000Z',
    ...overrides,
  };
}

describe('startChange', () => {
  it('clones a frozen parent into a fresh editable draft', () => {
    const parent = frozenParent({ firmwareTag: 'v1.0' });
    const change = makeChange();
    const { draft, change: returned } = startChange(parent, change, 'rev-2');

    expect(returned).toBe(change);
    expect(draft).not.toBe(parent);
    expect(draft.id).toBe('rev-2');
    expect(draft.parentRevisionId).toBe('rev-1');
    expect(draft.productId).toBe('prod-1');
    expect(draft.hash).toBe('');
    expect(draft.frozenAt).toBeUndefined();
    expect('frozenAt' in draft).toBe(false);
    expect(draft.firmwareTag).toBe('v1.0');
    expect(draft.name).toBe('ECO-1: swap R1 value');
    expect(draft.bom).toEqual(parent.bom);
    expect(draft.fileIds).toEqual(['file-1']);
    expect(isFrozenRevision(draft)).toBe(false);
    expect(Object.isFrozen(draft)).toBe(false);
    expect(Object.isFrozen(draft.bom)).toBe(false);
  });

  it('never mutates the (deep-frozen) parent, and draft edits do not leak into it', () => {
    const parent = frozenParent();
    const snapshot = JSON.parse(JSON.stringify(parent)) as Revision;
    const { draft } = startChange(parent, makeChange(), 'rev-2');

    expect(draft.bom).not.toBe(parent.bom);
    expect(draft.bom[0]).not.toBe(parent.bom[0]);
    expect(draft.fileIds).not.toBe(parent.fileIds);

    draft.bom[0].quantity = 99;
    draft.bom.push(bomLine({ refdes: 'U1', mpn: 'STM32F4' }));
    draft.fileIds.push('file-2');

    expect(JSON.parse(JSON.stringify(parent))).toEqual(snapshot);
    expect(parent.bom[0].quantity).toBe(1);
    expect(parent.bom).toHaveLength(2);
    expect(parent.fileIds).toEqual(['file-1']);
    expect(parent.hash).toBe(HASH_A);
    expect(parent.frozenAt).toBe(FROZEN_AT);
  });

  it('works from a genuinely freezeRevision-frozen parent', async () => {
    const parent = await freezeRevision(draftRevision(), [fileRef()], FROZEN_AT);
    const { draft } = startChange(parent, makeChange(), 'rev-2');
    expect(draft.parentRevisionId).toBe('rev-1');
    expect(draft.bom).toEqual(parent.bom);
    expect(Object.isFrozen(parent)).toBe(true);
  });

  it('falls back to "<parent name> (change)" when the title is blank but a description gives the reason', () => {
    const { draft } = startChange(
      frozenParent(),
      makeChange({ title: '  ', description: 'R1 overheats at full load' }),
      'rev-2',
    );
    expect(draft.name).toBe('Rev A (change)');
  });

  it('throws a RecordSpineError when the parent is not frozen', () => {
    const parent = draftRevision();
    let caught: unknown;
    try {
      startChange(parent, makeChange(), 'rev-2');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RecordValidationError);
    expect(caught).toBeInstanceOf(RecordSpineError);
    expect((caught as RecordSpineError).blockers.join('; ')).toMatch(/parent revision "rev-1" is not frozen/);
  });

  it('throws when the change has no reason (blank title and no description)', () => {
    expect(() => startChange(frozenParent(), makeChange({ title: '' }), 'rev-2')).toThrow(RecordValidationError);
    expect(() => startChange(frozenParent(), makeChange({ title: '   ', description: ' ' }), 'rev-2')).toThrow(
      /change reason is empty/,
    );
  });

  it('throws when fromRevisionId does not match the parent (including when absent)', () => {
    expect(() => startChange(frozenParent(), makeChange({ fromRevisionId: 'rev-9' }), 'rev-2')).toThrow(
      /fromRevisionId "rev-9" does not match parent revision "rev-1"/,
    );
    expect(() => startChange(frozenParent(), makeChange({ fromRevisionId: undefined }), 'rev-2')).toThrow(
      /has no fromRevisionId/,
    );
  });

  it('throws on linkage mismatches: product, toRevisionId, empty or reused new id', () => {
    expect(() => startChange(frozenParent(), makeChange({ productId: 'prod-9' }), 'rev-2')).toThrow(/productId/);
    expect(() => startChange(frozenParent(), makeChange({ toRevisionId: 'rev-3' }), 'rev-2')).toThrow(/toRevisionId/);
    expect(() => startChange(frozenParent(), makeChange(), ' ')).toThrow(/new revision id is empty/);
    expect(() => startChange(frozenParent(), makeChange(), 'rev-1')).toThrow(/must differ from parent/);
    // A matching toRevisionId is accepted.
    expect(() => startChange(frozenParent(), makeChange({ toRevisionId: 'rev-2' }), 'rev-2')).not.toThrow();
  });

  it('collects every blocker at once', () => {
    let caught: unknown;
    try {
      startChange(draftRevision(), makeChange({ title: '', fromRevisionId: 'rev-9' }), 'rev-2');
    } catch (error) {
      caught = error;
    }
    const { blockers } = caught as RecordValidationError;
    expect(blockers.length).toBe(3);
    expect(blockers.join('\n')).toMatch(/is not frozen/);
    expect(blockers.join('\n')).toMatch(/reason is empty/);
    expect(blockers.join('\n')).toMatch(/fromRevisionId/);
  });
});

describe('expandRefdes', () => {
  it('splits comma-joined references and trims empties', () => {
    expect(expandRefdes('R1')).toEqual(['R1']);
    expect(expandRefdes('R1,R2')).toEqual(['R1', 'R2']);
    expect(expandRefdes('R1, R2 ,C3')).toEqual(['R1', 'R2', 'C3']);
    expect(expandRefdes('')).toEqual([]);
    expect(expandRefdes(' , ')).toEqual([]);
  });
});

describe('summarizeChange', () => {
  it('scopes retest to exactly the refs of added/removed/changed lines, expanded and sorted', () => {
    const parent = frozenParent();
    const next: Revision = {
      ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }),
      bom: [
        bomLine({ quantity: 5 }), // R1 changed
        bomLine({ refdes: 'U1', mpn: 'STM32F4', value: undefined }), // added; C1,C2 removed
      ],
    };
    const summary = summarizeChange(parent, next);
    expect(summary.affectedRefdes).toEqual(['C1', 'C2', 'R1', 'U1']);
    expect(summary.requiresRetest).toBe(true);
    expect(summary.retestRefs).toEqual(['C1', 'C2', 'R1', 'U1']);
    expect(summary.retestRefs).not.toBe(summary.affectedRefdes);
    expect(summary.filesChanged).toBe(false);
    expect(summary.firmwareChanged).toBe(false);
    expect(summary.diff.bom.changed).toHaveLength(1);
    expect(summary.diff.bom.added.map((l) => l.refdes)).toEqual(['U1']);
    expect(summary.diff.bom.removed.map((l) => l.refdes)).toEqual(['C1,C2']);
  });

  it('deduplicates refs that appear in several touched lines', () => {
    const parent = frozenParent();
    // R1 gets a new mpn = removed + added, both expanding to R1.
    const next: Revision = {
      ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }),
      bom: [bomLine({ mpn: 'MPN-NEW' }), bomLine({ refdes: 'C1,C2', mpn: 'CL05A106', value: '10u', quantity: 2 })],
    };
    const summary = summarizeChange(parent, next);
    expect(summary.affectedRefdes).toEqual(['R1']);
    expect(summary.retestRefs).toEqual(['R1']);
  });

  it('requires retest on a firmware-only change, with no scoped refs', () => {
    const parent = frozenParent({ firmwareTag: 'v1.0' });
    const next: Revision = { ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }), firmwareTag: 'v1.1' };
    const summary = summarizeChange(parent, next);
    expect(summary.affectedRefdes).toEqual([]);
    expect(summary.firmwareChanged).toBe(true);
    expect(summary.requiresRetest).toBe(true);
    expect(summary.retestRefs).toEqual([]);
  });

  it('requires retest on a file-only change (by pinned hash when an index is given)', () => {
    const parent = frozenParent();
    const next: Revision = { ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }), fileIds: ['file-2'] };
    const files = [fileRef(), fileRef({ id: 'file-2', name: 'gerbers-v2.zip', sha256: HASH_B })];
    const summary = summarizeChange(parent, next, files);
    expect(summary.affectedRefdes).toEqual([]);
    expect(summary.filesChanged).toBe(true);
    expect(summary.requiresRetest).toBe(true);
    expect(summary.retestRefs).toEqual([]);

    // Same bytes under a new id is not a file change.
    const sameBytes = [fileRef(), fileRef({ id: 'file-2', name: 'renamed.zip', sha256: HASH_A })];
    expect(summarizeChange(parent, next, sameBytes).requiresRetest).toBe(false);
  });

  it('a no-op next revision requires no retest and scopes nothing', () => {
    const parent = frozenParent();
    const { draft } = startChange(parent, makeChange(), 'rev-2');
    const summary = summarizeChange(parent, draft);
    expect(isRevisionDiffEmpty(summary.diff)).toBe(true);
    expect(summary.affectedRefdes).toEqual([]);
    expect(summary.requiresRetest).toBe(false);
    expect(summary.retestRefs).toEqual([]);
    expect(summary.filesChanged).toBe(false);
    expect(summary.firmwareChanged).toBe(false);
  });
});

describe('validateChangeForFreeze', () => {
  function changedNext(overrides: Partial<Revision> = {}): Revision {
    return {
      ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }),
      bom: [bomLine({ quantity: 5 }), bomLine({ refdes: 'C1,C2', mpn: 'CL05A106', value: '10u', quantity: 2 })],
      ...overrides,
    };
  }

  it('passes for a well-linked change with a real diff', () => {
    const parent = frozenParent();
    const gate = validateChangeForFreeze(makeChange({ toRevisionId: 'rev-2' }), parent, changedNext());
    expect(gate.blockers).toEqual([]);
    expect(isGatePassing(gate)).toBe(true);
  });

  it('blocks a no-op change', () => {
    const parent = frozenParent();
    const { draft } = startChange(parent, makeChange(), 'rev-2');
    const gate = validateChangeForFreeze(makeChange(), parent, draft);
    expect(isGatePassing(gate)).toBe(false);
    expect(gate.blockers).toEqual([
      'change is a no-op: revision "rev-2" has no BOM, file or firmware differences from parent "rev-1"',
    ]);
  });

  it('a name-only change is still a no-op', () => {
    const parent = frozenParent();
    const next = changedNext({ bom: draftRevision().bom.map((l) => ({ ...l })), name: 'Renamed only' });
    expect(validateChangeForFreeze(makeChange(), parent, next).blockers.join('; ')).toMatch(/no-op/);
  });

  it('blocks when the change has no reason', () => {
    const gate = validateChangeForFreeze(makeChange({ title: '', description: undefined }), frozenParent(), changedNext());
    expect(gate.blockers.join('; ')).toMatch(/change reason is empty/);
    // A description alone is a reason.
    const ok = validateChangeForFreeze(
      makeChange({ title: '', description: 'field failure on R1' }),
      frozenParent(),
      changedNext(),
    );
    expect(ok.blockers).toEqual([]);
  });

  it('blocks when next does not descend from the parent', () => {
    const gate = validateChangeForFreeze(makeChange(), frozenParent(), changedNext({ parentRevisionId: 'rev-9' }));
    expect(gate.blockers.join('; ')).toMatch(/parentRevisionId "rev-9" does not match parent revision "rev-1"/);
    const missing = validateChangeForFreeze(makeChange(), frozenParent(), changedNext({ parentRevisionId: undefined }));
    expect(missing.blockers.join('; ')).toMatch(/parentRevisionId/);
  });

  it('blocks on every change-linkage mismatch', () => {
    const parent = frozenParent();
    expect(validateChangeForFreeze(makeChange({ fromRevisionId: 'rev-9' }), parent, changedNext()).blockers.join('; ')).toMatch(/fromRevisionId/);
    expect(validateChangeForFreeze(makeChange({ fromRevisionId: undefined }), parent, changedNext()).blockers.join('; ')).toMatch(/has no fromRevisionId/);
    expect(validateChangeForFreeze(makeChange({ toRevisionId: 'rev-3' }), parent, changedNext()).blockers.join('; ')).toMatch(/toRevisionId "rev-3" does not match next revision "rev-2"/);
    expect(validateChangeForFreeze(makeChange({ productId: 'prod-9' }), parent, changedNext()).blockers.join('; ')).toMatch(/change productId/);
    expect(validateChangeForFreeze(makeChange(), parent, changedNext({ productId: 'prod-9' })).blockers.join('; ')).toMatch(/next revision productId/);
  });

  it('a firmware-only or file-only diff is not a no-op', () => {
    const parent = frozenParent({ firmwareTag: 'v1.0' });
    const fwNext: Revision = { ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }), firmwareTag: 'v1.1' };
    expect(validateChangeForFreeze(makeChange(), parent, fwNext).blockers).toEqual([]);

    const fileNext: Revision = { ...draftRevision({ id: 'rev-2', parentRevisionId: 'rev-1' }), fileIds: ['file-2'] };
    expect(validateChangeForFreeze(makeChange(), frozenParent(), fileNext).blockers).toEqual([]);
  });

  it('collects multiple blockers at once', () => {
    const parent = frozenParent();
    const { draft } = startChange(parent, makeChange(), 'rev-2');
    const gate = validateChangeForFreeze(makeChange({ title: '', fromRevisionId: 'rev-9' }), parent, {
      ...draft,
      parentRevisionId: 'rev-8',
    });
    expect(gate.blockers.length).toBeGreaterThanOrEqual(4);
    expect(gate.blockers.join('\n')).toMatch(/reason is empty/);
    expect(gate.blockers.join('\n')).toMatch(/fromRevisionId/);
    expect(gate.blockers.join('\n')).toMatch(/parentRevisionId/);
    expect(gate.blockers.join('\n')).toMatch(/no-op/);
  });

  it('end to end: start, edit, summarize, validate, freeze', async () => {
    const parent = await freezeRevision(draftRevision(), [fileRef()], FROZEN_AT);
    const change = makeChange({ toRevisionId: 'rev-2' });
    const { draft } = startChange(parent, change, 'rev-2');
    const edited: Revision = { ...draft, bom: draft.bom.map((l) => (l.refdes === 'R1' ? { ...l, value: '4k7' } : l)) };

    const summary = summarizeChange(parent, edited, [fileRef()]);
    expect(summary.retestRefs).toEqual(['R1']);
    expect(validateChangeForFreeze(change, parent, edited).blockers).toEqual([]);

    const frozen = await freezeRevision(edited, [fileRef()], '2026-01-17T09:00:00.000Z');
    expect(frozen.parentRevisionId).toBe('rev-1');
    expect(frozen.hash).not.toBe(parent.hash);
    expect(summarizeChange(parent, frozen).affectedRefdes).toEqual(['R1']);
  });
});
