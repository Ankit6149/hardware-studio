import { RecordValidationError } from './errors';
import { diffRevisions, isFrozenRevision } from './revision';
import type { RevisionDiff } from './revision';
import type { Change, DesignFileRef, GateResult, Revision } from './types';
import { makeGateResult } from './types';

/**
 * ECO-lite change flow over the frozen-revision spine.
 *
 * A change may only start from a frozen parent. `startChange` clones that
 * parent into a new editable draft; the parent is never mutated. The
 * `Change` record (see types.ts) carries the reason for the change in its
 * `title` / `description` — there is no `reason` field — so a change is
 * reason-less only when both are blank.
 */

export interface StartChangeResult {
  draft: Revision;
  change: Change;
}

export interface ChangeSummary {
  diff: RevisionDiff;
  affectedRefdes: string[];
  filesChanged: boolean;
  firmwareChanged: boolean;
  requiresRetest: boolean;
  retestRefs: string[];
}

/** Expands a BOM refdes cell such as "R1,R2" into individual references. */
export function expandRefdes(refdes: string): string[] {
  return refdes
    .split(/[\s,;]+/)
    .map((ref) => ref.trim())
    .filter((ref) => ref !== '');
}

export function isRevisionDiffEmpty(diff: RevisionDiff): boolean {
  return (
    diff.bom.added.length === 0 &&
    diff.bom.removed.length === 0 &&
    diff.bom.changed.length === 0 &&
    diff.files.added.length === 0 &&
    diff.files.removed.length === 0 &&
    !diff.firmwareTag.changed
  );
}

function hasReason(change: Change): boolean {
  return change.title.trim() !== '' || (change.description ?? '').trim() !== '';
}

const REASON_EMPTY_BLOCKER = 'change reason is empty: title and description are both blank';

function startChangeBlockers(parent: Revision, change: Change, newRevisionId: string): string[] {
  const blockers: string[] = [];
  if (!isFrozenRevision(parent)) {
    blockers.push(`parent revision "${parent.id}" is not frozen; a change can only start from a frozen revision`);
  }
  if (!hasReason(change)) blockers.push(REASON_EMPTY_BLOCKER);
  if (change.fromRevisionId === undefined) {
    blockers.push(`change "${change.id}" has no fromRevisionId; expected parent revision "${parent.id}"`);
  } else if (change.fromRevisionId !== parent.id) {
    blockers.push(
      `change fromRevisionId "${change.fromRevisionId}" does not match parent revision "${parent.id}"`,
    );
  }
  if (change.productId !== parent.productId) {
    blockers.push(
      `change productId "${change.productId}" does not match parent productId "${parent.productId}"`,
    );
  }
  if (change.toRevisionId !== undefined && change.toRevisionId !== newRevisionId) {
    blockers.push(
      `change toRevisionId "${change.toRevisionId}" does not match new revision "${newRevisionId}"`,
    );
  }
  if (newRevisionId.trim() === '') {
    blockers.push('new revision id is empty');
  } else if (newRevisionId === parent.id) {
    blockers.push(`new revision id "${newRevisionId}" must differ from parent revision id`);
  }
  return blockers;
}

/**
 * Starts a change from a frozen parent revision. Returns a NEW editable
 * draft that deep-clones the parent's content under `newRevisionId`, plus
 * the (unchanged) change record. The parent is never mutated. Throws
 * RecordValidationError (a RecordSpineError) listing every blocker when
 * the parent is not frozen, the change has no reason, or its linkage does
 * not match the parent.
 */
export function startChange(
  frozenParent: Revision,
  change: Change,
  newRevisionId: string,
): StartChangeResult {
  const blockers = startChangeBlockers(frozenParent, change, newRevisionId);
  if (blockers.length > 0) throw new RecordValidationError(blockers);

  const title = change.title.trim();
  const draft: Revision = {
    id: newRevisionId,
    productId: frozenParent.productId,
    name: title !== '' ? title : `${frozenParent.name} (change)`,
    parentRevisionId: frozenParent.id,
    fileIds: [...frozenParent.fileIds],
    bom: frozenParent.bom.map((line) => ({ ...line })),
    hash: '',
  };
  if (frozenParent.firmwareTag !== undefined) draft.firmwareTag = frozenParent.firmwareTag;
  return { draft, change };
}

/**
 * Summarizes the impact of `next` relative to `parent`: the structural
 * diff, the sorted unique reference designators touched by added, removed
 * or changed BOM lines, and whether retest is required. Retest is scoped
 * to exactly the affected references.
 */
export function summarizeChange(
  parent: Revision,
  next: Revision,
  files?: readonly DesignFileRef[],
): ChangeSummary {
  const diff = diffRevisions(parent, next, files);

  const refs = new Set<string>();
  for (const line of diff.bom.added) for (const ref of expandRefdes(line.refdes)) refs.add(ref);
  for (const line of diff.bom.removed) for (const ref of expandRefdes(line.refdes)) refs.add(ref);
  for (const entry of diff.bom.changed) for (const ref of expandRefdes(entry.refdes)) refs.add(ref);

  const affectedRefdes = [...refs].sort((a, b) => a.localeCompare(b));
  const filesChanged = diff.files.added.length > 0 || diff.files.removed.length > 0;
  const firmwareChanged = diff.firmwareTag.changed;
  const requiresRetest = affectedRefdes.length > 0 || filesChanged || firmwareChanged;

  return {
    diff,
    affectedRefdes,
    filesChanged,
    firmwareChanged,
    requiresRetest,
    retestRefs: requiresRetest ? [...affectedRefdes] : [],
  };
}

/**
 * Gate for freezing `next` as the result of `change` applied to `parent`.
 * Passing means `blockers` is empty (see GateResult). A no-op change —
 * one whose diff against the parent is empty — is always blocked.
 */
export function validateChangeForFreeze(
  change: Change,
  parent: Revision,
  next: Revision,
  files?: readonly DesignFileRef[],
): GateResult {
  const blockers: string[] = [];

  if (!hasReason(change)) blockers.push(REASON_EMPTY_BLOCKER);

  if (next.parentRevisionId !== parent.id) {
    blockers.push(
      `next revision parentRevisionId "${next.parentRevisionId ?? ''}" does not match parent revision "${parent.id}"`,
    );
  }

  if (change.fromRevisionId === undefined) {
    blockers.push(`change "${change.id}" has no fromRevisionId; expected parent revision "${parent.id}"`);
  } else if (change.fromRevisionId !== parent.id) {
    blockers.push(
      `change fromRevisionId "${change.fromRevisionId}" does not match parent revision "${parent.id}"`,
    );
  }
  if (change.toRevisionId !== undefined && change.toRevisionId !== next.id) {
    blockers.push(
      `change toRevisionId "${change.toRevisionId}" does not match next revision "${next.id}"`,
    );
  }
  if (change.productId !== parent.productId) {
    blockers.push(
      `change productId "${change.productId}" does not match parent productId "${parent.productId}"`,
    );
  }
  if (next.productId !== parent.productId) {
    blockers.push(
      `next revision productId "${next.productId}" does not match parent productId "${parent.productId}"`,
    );
  }

  if (isRevisionDiffEmpty(diffRevisions(parent, next, files))) {
    blockers.push(
      `change is a no-op: revision "${next.id}" has no BOM, file or firmware differences from parent "${parent.id}"`,
    );
  }

  return makeGateResult(blockers);
}
