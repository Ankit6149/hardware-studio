import { canonicalJson, isSha256Hex, sha256Hex } from './canonical';
import { FrozenRevisionError, RecordValidationError } from './errors';
import type { BomLine, DesignFileRef, Revision } from './types';

/** Identity of a BOM line for diffing / duplicate detection: refdes + mpn. */
export function bomLineKey(line: Pick<BomLine, 'refdes' | 'mpn'>): string {
  return `${line.refdes}\u0000${line.mpn}`;
}

export function isFrozenRevision(revision: Revision): boolean {
  return revision.frozenAt !== undefined || Object.isFrozen(revision);
}

/**
 * Guard every edit path must call first. Throws FrozenRevisionError when
 * the revision has been frozen, making mutation of a frozen revision
 * impossible through this API.
 */
export function assertEditable(revision: Revision): void {
  if (isFrozenRevision(revision)) {
    throw new FrozenRevisionError(revision.id);
  }
}

/** Returns a NEW draft revision with the given BOM. Throws if frozen. */
export function withBom(revision: Revision, bom: readonly BomLine[]): Revision {
  assertEditable(revision);
  return { ...revision, bom: bom.map((line) => ({ ...line })), hash: '' };
}

/** Returns a NEW draft revision with the given name. Throws if frozen. */
export function renameRevision(revision: Revision, name: string): Revision {
  assertEditable(revision);
  return { ...revision, name, hash: '' };
}

function validateDraftForFreeze(revision: Revision, files: readonly DesignFileRef[] | undefined): string[] {
  const blockers: string[] = [];
  if (revision.id.trim() === '') blockers.push('revision id is empty');
  if (revision.productId.trim() === '') blockers.push('revision productId is empty');
  if (revision.name.trim() === '') blockers.push('revision name is empty');

  const seenBomKeys = new Set<string>();
  revision.bom.forEach((line, index) => {
    if (line.refdes.trim() === '') blockers.push(`bom[${index}] refdes is empty`);
    if (line.mpn.trim() === '') blockers.push(`bom[${index}] mpn is empty`);
    if (!Number.isFinite(line.quantity) || !Number.isInteger(line.quantity) || line.quantity < 0) {
      blockers.push(`bom[${index}] quantity must be a non-negative integer`);
    }
    const key = bomLineKey(line);
    if (seenBomKeys.has(key)) blockers.push(`duplicate BOM line for refdes "${line.refdes}" mpn "${line.mpn}"`);
    seenBomKeys.add(key);
  });

  const seenFileIds = new Set<string>();
  for (const fileId of revision.fileIds) {
    if (seenFileIds.has(fileId)) blockers.push(`duplicate fileId "${fileId}"`);
    seenFileIds.add(fileId);
  }

  if (files !== undefined) {
    const byId = new Map(files.map((file) => [file.id, file]));
    for (const fileId of revision.fileIds) {
      const file = byId.get(fileId);
      if (file === undefined) {
        blockers.push(`fileId "${fileId}" has no DesignFileRef; cannot pin its hash`);
      } else if (!isSha256Hex(file.sha256)) {
        blockers.push(`file "${fileId}" sha256 is not a 64-char hex digest`);
      }
    }
  }
  return blockers;
}

/**
 * Content that defines a revision's identity for hashing. Excludes the
 * revision `id`, its own `hash`, and `frozenAt`. BOM lines and file
 * references are sorted so the hash depends on content, not ordering.
 */
function revisionHashContent(
  revision: Revision,
  files: readonly DesignFileRef[] | undefined,
): Record<string, unknown> {
  const sortedBom = [...revision.bom].sort((a, b) => {
    const byKey = bomLineKey(a).localeCompare(bomLineKey(b));
    return byKey !== 0 ? byKey : canonicalJson(a).localeCompare(canonicalJson(b));
  });
  let fileHashes: { fileId: string; sha256: string }[] | null = null;
  if (files !== undefined) {
    const byId = new Map(files.map((file) => [file.id, file]));
    fileHashes = revision.fileIds
      .map((fileId) => {
        const file = byId.get(fileId);
        // Validated before hashing in freezeRevision; computeRevisionHash
        // callers get the same guard via validateDraftForFreeze there.
        return { fileId, sha256: file === undefined ? '' : file.sha256.toLowerCase() };
      })
      .sort((a, b) => a.fileId.localeCompare(b.fileId));
  }
  return {
    bom: sortedBom,
    fileHashes,
    fileIds: [...revision.fileIds].sort(),
    firmwareTag: revision.firmwareTag ?? null,
    name: revision.name,
    parentRevisionId: revision.parentRevisionId ?? null,
    productId: revision.productId,
  };
}

/** Computes the content hash a revision would freeze with. Read-only. */
export async function computeRevisionHash(
  revision: Revision,
  files?: readonly DesignFileRef[],
): Promise<string> {
  return sha256Hex(canonicalJson(revisionHashContent(revision, files)));
}

function deepFreezeRevision(revision: Revision): Revision {
  for (const line of revision.bom) Object.freeze(line);
  Object.freeze(revision.bom);
  Object.freeze(revision.fileIds);
  Object.freeze(revision);
  return revision;
}

/**
 * Freezes a draft revision: validates it, computes the SHA-256 over its
 * canonical content (including pinned file hashes when `files` is given),
 * stamps `frozenAt`, and returns a NEW deeply-frozen object. The input
 * draft is never mutated. Freezing an already-frozen revision throws.
 * Invalid content throws RecordValidationError with every blocker listed.
 */
export async function freezeRevision(
  revision: Revision,
  files?: readonly DesignFileRef[],
  frozenAt: string = new Date().toISOString(),
): Promise<Revision> {
  assertEditable(revision);
  const blockers = validateDraftForFreeze(revision, files);
  if (blockers.length > 0) throw new RecordValidationError(blockers);

  const hash = await computeRevisionHash(revision, files);
  const frozen: Revision = {
    id: revision.id,
    productId: revision.productId,
    name: revision.name,
    fileIds: [...revision.fileIds],
    bom: revision.bom.map((line) => ({ ...line })),
    frozenAt,
    hash,
  };
  if (revision.parentRevisionId !== undefined) frozen.parentRevisionId = revision.parentRevisionId;
  if (revision.firmwareTag !== undefined) frozen.firmwareTag = revision.firmwareTag;
  return deepFreezeRevision(frozen);
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

export interface BomLineChange {
  key: string;
  refdes: string;
  mpn: string;
  before: BomLine;
  after: BomLine;
  /** Names of fields whose canonical value differs. */
  fields: string[];
}

export interface FileDiffEntry {
  fileId: string;
  /** Pinned hash when a DesignFileRef index was supplied, else null. */
  sha256: string | null;
}

export interface RevisionDiff {
  bom: {
    added: BomLine[];
    removed: BomLine[];
    changed: BomLineChange[];
  };
  files: {
    added: FileDiffEntry[];
    removed: FileDiffEntry[];
  };
  firmwareTag: {
    before: string | null;
    after: string | null;
    changed: boolean;
  };
}

function changedFields(before: BomLine, after: BomLine): string[] {
  const beforeRecord = before as unknown as Record<string, unknown>;
  const afterRecord = after as unknown as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(beforeRecord), ...Object.keys(afterRecord)])).sort();
  return keys.filter(
    (key) => canonicalJson(beforeRecord[key] ?? null) !== canonicalJson(afterRecord[key] ?? null),
  );
}

/**
 * Diffs two revisions.
 * - BOM lines are matched by refdes+mpn: unmatched lines are added/removed,
 *   matched lines with any differing field are `changed`.
 * - Files are matched by pinned SHA-256 when `files` (a DesignFileRef
 *   index covering both revisions) is supplied — the same bytes under a
 *   new file id are neither added nor removed. Without an index, matching
 *   falls back to fileId and `sha256` is reported as null.
 * - firmwareTag change is reported explicitly.
 * All output lists are deterministically sorted.
 */
export function diffRevisions(
  before: Revision,
  after: Revision,
  files?: readonly DesignFileRef[],
): RevisionDiff {
  const beforeBom = new Map(before.bom.map((line) => [bomLineKey(line), line]));
  const afterBom = new Map(after.bom.map((line) => [bomLineKey(line), line]));

  const added: BomLine[] = [];
  const changed: BomLineChange[] = [];
  for (const [key, afterLine] of afterBom) {
    const beforeLine = beforeBom.get(key);
    if (beforeLine === undefined) {
      added.push(afterLine);
    } else if (canonicalJson(beforeLine) !== canonicalJson(afterLine)) {
      changed.push({
        key,
        refdes: afterLine.refdes,
        mpn: afterLine.mpn,
        before: beforeLine,
        after: afterLine,
        fields: changedFields(beforeLine, afterLine),
      });
    }
  }
  const removed: BomLine[] = [];
  for (const [key, beforeLine] of beforeBom) {
    if (!afterBom.has(key)) removed.push(beforeLine);
  }
  const byKey = (a: BomLine, b: BomLine): number => bomLineKey(a).localeCompare(bomLineKey(b));
  added.sort(byKey);
  removed.sort(byKey);
  changed.sort((a, b) => a.key.localeCompare(b.key));

  const fileIndex = files === undefined ? undefined : new Map(files.map((file) => [file.id, file]));
  const hashOf = (fileId: string): string | null => {
    const file = fileIndex?.get(fileId);
    return file === undefined ? null : file.sha256.toLowerCase();
  };
  const identityOf = (fileId: string): string => hashOf(fileId) ?? `id:${fileId}`;

  const beforeIdentities = new Map(before.fileIds.map((fileId) => [identityOf(fileId), fileId]));
  const afterIdentities = new Map(after.fileIds.map((fileId) => [identityOf(fileId), fileId]));

  const filesAdded: FileDiffEntry[] = [];
  for (const [identity, fileId] of afterIdentities) {
    if (!beforeIdentities.has(identity)) filesAdded.push({ fileId, sha256: hashOf(fileId) });
  }
  const filesRemoved: FileDiffEntry[] = [];
  for (const [identity, fileId] of beforeIdentities) {
    if (!afterIdentities.has(identity)) filesRemoved.push({ fileId, sha256: hashOf(fileId) });
  }
  const byFileId = (a: FileDiffEntry, b: FileDiffEntry): number => a.fileId.localeCompare(b.fileId);
  filesAdded.sort(byFileId);
  filesRemoved.sort(byFileId);

  const firmwareBefore = before.firmwareTag ?? null;
  const firmwareAfter = after.firmwareTag ?? null;

  return {
    bom: { added, removed, changed },
    files: { added: filesAdded, removed: filesRemoved },
    firmwareTag: {
      before: firmwareBefore,
      after: firmwareAfter,
      changed: firmwareBefore !== firmwareAfter,
    },
  };
}
