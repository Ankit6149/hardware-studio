import {
  DESIGN_FILE_KINDS,
  canonicalJson,
  computeRevisionHash,
  evaluateTestRun,
  isSha256Hex,
  sha256Hex,
} from '../record';
import type { DesignFileKind, DesignFileRef, Revision, TestRun } from '../record';

/**
 * Factory release-pack gate.
 *
 * Fail-closed by construction: a pack is released (`ok: true`) only when
 * every check passes, and a manifest is emitted only for a passing pack
 * (`manifest: null` whenever `blockers` is non-empty). Nothing is faked —
 * the revision hash is recomputed with `computeRevisionHash`, every test
 * verdict is re-derived with `evaluateTestRun` (a stored verdict is never
 * trusted), and `manifestHash` is a real SHA-256 over the canonical JSON
 * of the manifest core.
 *
 * The verifier always recomputes the revision hash against the supplied
 * file index, so the revision must have been frozen with that same index
 * (`freezeRevision(revision, files)`); any other hash basis fails closed
 * as `hash-mismatch`. Two blocker values are stable bare codes, exactly
 * `hash-mismatch` and `no-test-evidence`; all others are `code: detail`.
 */

/** File kinds a factory pack must pin unless the caller overrides them. */
export const DEFAULT_REQUIRED_FILE_KINDS: readonly DesignFileKind[] = [
  'gerber-zip',
  'bom-csv',
  'cpl-csv',
] as const;

export interface FactoryPackInput {
  /** The revision proposed for release. Must already be frozen. */
  revision: Revision;
  /** Design file index the revision's `fileIds` resolve against. */
  files: readonly DesignFileRef[];
  /** Candidate test runs; only runs for `revision.id` are considered. */
  testRuns: readonly TestRun[];
  /**
   * File kinds that must be present among the revision's pinned files.
   * Defaults to `DEFAULT_REQUIRED_FILE_KINDS` when omitted.
   */
  requiredKinds?: readonly DesignFileKind[];
}

export interface FactoryPackManifestFile {
  name: string;
  kind: DesignFileKind;
  /** Lowercase hex SHA-256 pinned by the revision. */
  sha256: string;
  sizeBytes: number;
}

/** Manifest content covered by `manifestHash` (everything except it). */
export interface FactoryPackManifestCore {
  productId: string;
  revisionId: string;
  /** The revision's verified stored hash, lowercase hex. */
  revisionHash: string;
  /** Pinned files, sorted by (name, kind, sha256, sizeBytes). */
  files: FactoryPackManifestFile[];
  bomLineCount: number;
  firmwareTag: string | null;
  /** Number of test runs for this revision (all derived `pass`). */
  testRunCount: number;
}

export interface FactoryPackManifest extends FactoryPackManifestCore {
  /** `sha256Hex(canonicalJson(manifest core))`, lowercase hex. */
  manifestHash: string;
}

export interface FactoryPackResult {
  /** True iff `blockers` is empty. */
  ok: boolean;
  blockers: string[];
  /** Present only for a passing pack; `null` when blocked. */
  manifest: FactoryPackManifest | null;
}

/** Code-unit string comparison (locale-independent, so hashes are stable). */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareManifestFiles(a: FactoryPackManifestFile, b: FactoryPackManifestFile): number {
  return (
    compareStrings(a.name, b.name) ||
    compareStrings(a.kind, b.kind) ||
    compareStrings(a.sha256, b.sha256) ||
    a.sizeBytes - b.sizeBytes
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Evaluates whether a frozen revision may be released as a factory pack.
 * Checks, in order: frozen state, revision-hash verification, pinned-file
 * resolution and SHA-256 validity, required file kinds, and test evidence
 * (verdicts re-derived, never trusted). Every failure is a blocker.
 */
export async function evaluateFactoryPack(input: FactoryPackInput): Promise<FactoryPackResult> {
  const { revision, files, testRuns } = input;
  const requiredKinds = input.requiredKinds ?? DEFAULT_REQUIRED_FILE_KINDS;
  const blockers: string[] = [];

  if (revision.id.trim() === '') blockers.push('invalid-revision: revision id is empty');
  if (revision.productId.trim() === '') {
    blockers.push('invalid-revision: revision productId is empty');
  }

  // Frozen means: non-empty stored hash AND a freeze timestamp.
  const isFrozen =
    revision.hash.trim() !== '' &&
    revision.frozenAt !== undefined &&
    revision.frozenAt.trim() !== '';
  if (!isFrozen) {
    blockers.push(
      `revision-not-frozen: revision "${revision.id}" must be frozen (non-empty hash and frozenAt) before release`,
    );
  } else {
    if (!isSha256Hex(revision.hash)) {
      blockers.push(
        `invalid-revision-hash: revision "${revision.id}" hash is not a 64-char hex SHA-256 digest`,
      );
    }
    try {
      const computedHash = await computeRevisionHash(revision, files);
      if (computedHash.toLowerCase() !== revision.hash.toLowerCase()) {
        blockers.push('hash-mismatch');
      }
    } catch (error) {
      blockers.push(`hash-computation-failed: ${errorMessage(error)}`);
    }
  }

  // Every pinned fileId must resolve to a DesignFileRef with a valid SHA-256.
  const filesById = new Map<string, DesignFileRef>();
  for (const file of files) {
    if (filesById.has(file.id)) {
      blockers.push(`duplicate-file-id: "${file.id}" appears more than once in files`);
    } else {
      filesById.set(file.id, file);
    }
  }
  const pinnedFiles: DesignFileRef[] = [];
  const seenPinnedIds = new Set<string>();
  for (const fileId of revision.fileIds) {
    if (seenPinnedIds.has(fileId)) {
      blockers.push(`duplicate-file-id: revision pins "${fileId}" more than once`);
      continue;
    }
    seenPinnedIds.add(fileId);
    const file = filesById.get(fileId);
    if (file === undefined) {
      blockers.push(`unresolved-file: fileId "${fileId}" has no DesignFileRef`);
      continue;
    }
    pinnedFiles.push(file);
    if (!isSha256Hex(file.sha256)) {
      blockers.push(`invalid-file-sha256: file "${fileId}" sha256 is not a 64-char hex digest`);
    }
    if (file.name.trim() === '') {
      blockers.push(`invalid-file: file "${fileId}" name is empty`);
    }
    if (!(DESIGN_FILE_KINDS as readonly string[]).includes(file.kind)) {
      blockers.push(
        `invalid-file-kind: file "${fileId}" kind "${String(file.kind)}" is not a known design file kind`,
      );
    }
    if (!Number.isFinite(file.sizeBytes) || file.sizeBytes < 0) {
      blockers.push(
        `invalid-file-size: file "${fileId}" sizeBytes must be a finite non-negative number`,
      );
    }
  }

  // Every required kind must be present among the pinned files.
  const pinnedKinds = new Set<DesignFileKind>(pinnedFiles.map((file) => file.kind));
  for (const kind of requiredKinds) {
    if (!(DESIGN_FILE_KINDS as readonly string[]).includes(kind)) {
      blockers.push(`unknown-required-kind: ${String(kind)}`);
    } else if (!pinnedKinds.has(kind)) {
      blockers.push(`missing-required-kind: ${kind}`);
    }
  }

  // Test evidence: verdicts are re-derived; a stored verdict is never trusted.
  const revisionRuns = testRuns.filter((run) => run.revisionId === revision.id);
  if (revisionRuns.length === 0) {
    blockers.push('no-test-evidence');
  } else {
    for (const run of revisionRuns) {
      const evaluation = evaluateTestRun(run);
      if (evaluation.verdict !== 'pass') {
        const label = run.id ?? run.unitSerial;
        const reasons = [
          ...evaluation.blockers,
          ...evaluation.failures.map((failure) => `${failure.name}: ${failure.reason}`),
        ];
        const suffix = reasons.length > 0 ? ` - ${reasons.join('; ')}` : '';
        blockers.push(
          `test-run-not-pass: run "${label}" derived verdict "${evaluation.verdict}" (stored "${run.verdict}")${suffix}`,
        );
      }
    }
  }

  if (blockers.length > 0) {
    return { ok: false, blockers, manifest: null };
  }

  const manifestCore: FactoryPackManifestCore = {
    productId: revision.productId,
    revisionId: revision.id,
    revisionHash: revision.hash.toLowerCase(),
    files: pinnedFiles
      .map((file) => ({
        name: file.name,
        kind: file.kind,
        sha256: file.sha256.toLowerCase(),
        sizeBytes: file.sizeBytes,
      }))
      .sort(compareManifestFiles),
    bomLineCount: revision.bom.length,
    firmwareTag: revision.firmwareTag ?? null,
    testRunCount: revisionRuns.length,
  };

  let manifestHash: string;
  try {
    manifestHash = await sha256Hex(canonicalJson(manifestCore));
  } catch (error) {
    return {
      ok: false,
      blockers: [`manifest-hash-failed: ${errorMessage(error)}`],
      manifest: null,
    };
  }

  return { ok: true, blockers: [], manifest: { ...manifestCore, manifestHash } };
}
