import { isFrozenRevision } from './revision';
import type { Build, Change, DesignFileRef, RecordBundle, Revision, TestRun } from './types';

export interface BundleCounts {
  files: number;
  revisions: number;
  frozenRevisions: number;
  builds: number;
  units: number;
  procedures: number;
  testRuns: number;
  changes: number;
}

export interface LatestFrozenSummary {
  id: string;
  name: string;
  hash: string;
  frozenAt: string;
  bomLines: number;
  fileCount: number;
}

export interface UnitsByFirmware {
  stamped: number;
  unstamped: number;
}

export interface VerdictCounts {
  pass: number;
  fail: number;
  blocked: number;
  skipped: number;
}

export type BundleSummary =
  | { loaded: false }
  | {
      loaded: true;
      productName: string;
      counts: BundleCounts;
      latestFrozen: LatestFrozenSummary | null;
      unitsByFirmware: UnitsByFirmware;
      verdictCounts: VerdictCounts;
      openChanges: Change[];
    };

export interface RevisionDescription {
  revision: Revision;
  files: DesignFileRef[];
  missingFileIds: string[];
  builds: Build[];
  runs: TestRun[];
  /** Alias for `runs`. */
  testRuns: TestRun[];
}

/**
 * Pure, deterministic summary of a bundle. Never mutates the bundle.
 * `latestFrozen` is the frozen revision with the maximum `frozenAt`
 * (ISO string comparison); ties keep the first such revision in bundle order.
 * `openChanges` are changes whose `toRevisionId` is unset, or whose target
 * revision is missing or not frozen.
 */
export function summarizeBundle(bundle: RecordBundle | null): BundleSummary {
  if (bundle === null) return { loaded: false };

  const revisionsById = new Map(bundle.revisions.map((rev) => [rev.id, rev] as const));

  let frozenRevisions = 0;
  let latest: Revision | null = null;
  for (const revision of bundle.revisions) {
    if (!isFrozenRevision(revision)) continue;
    frozenRevisions += 1;
    if (revision.frozenAt === undefined) continue;
    if (latest === null || revision.frozenAt > (latest.frozenAt as string)) {
      latest = revision;
    }
  }

  let stamped = 0;
  let unstamped = 0;
  for (const unit of bundle.units) {
    if (unit.firmwareHash !== undefined && unit.firmwareHash !== '') stamped += 1;
    else unstamped += 1;
  }

  const verdictCounts: VerdictCounts = { pass: 0, fail: 0, blocked: 0, skipped: 0 };
  for (const run of bundle.testRuns) {
    const verdict = run.verdict as string;
    if (verdict === 'pass') verdictCounts.pass += 1;
    else if (verdict === 'fail') verdictCounts.fail += 1;
    else if (verdict === 'blocked') verdictCounts.blocked += 1;
    else if (verdict === 'skipped') verdictCounts.skipped += 1;
  }

  const openChanges = bundle.changes.filter((change) => {
    if (change.toRevisionId === undefined || change.toRevisionId === '') return true;
    const target = revisionsById.get(change.toRevisionId);
    return target === undefined || !isFrozenRevision(target);
  });

  return {
    loaded: true,
    productName: bundle.product.name,
    counts: {
      files: bundle.files.length,
      revisions: bundle.revisions.length,
      frozenRevisions,
      builds: bundle.builds.length,
      units: bundle.units.length,
      procedures: bundle.procedures.length,
      testRuns: bundle.testRuns.length,
      changes: bundle.changes.length,
    },
    latestFrozen:
      latest === null
        ? null
        : {
            id: latest.id,
            name: latest.name,
            hash: latest.hash,
            frozenAt: latest.frozenAt as string,
            bomLines: latest.bom.length,
            fileCount: latest.fileIds.length,
          },
    unitsByFirmware: { stamped, unstamped },
    verdictCounts,
    openChanges,
  };
}

/**
 * Resolves one revision in context. Returns null for an unknown id (or a
 * null bundle). `files` follows `revision.fileIds` order; ids with no
 * DesignFileRef are omitted from `files` and listed in `missingFileIds`
 * (also in fileIds order). Builds/runs keep bundle order.
 */
export function describeRevision(
  bundle: RecordBundle | null,
  revisionId: string,
): RevisionDescription | null {
  if (bundle === null) return null;
  const revision = bundle.revisions.find((rev) => rev.id === revisionId);
  if (revision === undefined) return null;

  const filesById = new Map(bundle.files.map((file) => [file.id, file] as const));
  const files: DesignFileRef[] = [];
  const missingFileIds: string[] = [];
  for (const fileId of revision.fileIds) {
    const file = filesById.get(fileId);
    if (file === undefined) missingFileIds.push(fileId);
    else files.push(file);
  }

  const builds = bundle.builds.filter((build) => build.revisionId === revisionId);
  const runs = bundle.testRuns.filter((run) => run.revisionId === revisionId);

  return { revision, files, missingFileIds, builds, runs, testRuns: runs };
}
