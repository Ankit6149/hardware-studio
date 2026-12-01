import { checkGerberPack } from '../checks/gerberPack';
import type { GerberPackResult } from '../checks/gerberPack';
import type { DesignFileRef, Revision, TestRun } from '../record';
import { evaluateFactoryPack } from './factoryPack';
import type { FactoryPackResult } from './factoryPack';

/** Alias matching the readiness contract's name for the Gerber check result. */
export type GerberCheckResult = GerberPackResult;

export interface PackReadinessInput {
  /** The revision proposed for release. Must already be frozen. */
  revision: Revision;
  /** Design file index the revision's `fileIds` resolve against. */
  files: readonly DesignFileRef[];
  /** Candidate test runs; only runs for `revision.id` are considered. */
  testRuns: readonly TestRun[];
  /**
   * File names inside the Gerber pack. `undefined` means the caller did
   * not list them, which fails closed (see below); an explicit `[]` is a
   * provided-but-empty list and is checked like any other list.
   */
  gerberNames?: readonly string[];
  /** Total copper layer count forwarded to the Gerber check, when given. */
  layers?: number;
}

export interface PackReadinessResult {
  /** True only when both the factory gate and the Gerber check pass. */
  ok: boolean;
  /**
   * Combined blockers in deterministic order: every factory blocker
   * (prefixed `factory: `, in factory-gate order) followed by every
   * Gerber blocker (prefixed `gerber: `, in Gerber-check order).
   */
  blockers: string[];
  factory: FactoryPackResult;
  /** `null` when `gerberNames` was not provided and no check could run. */
  gerber: GerberCheckResult | null;
}

const GERBER_NOT_PROVIDED = 'gerber file list not provided - fab completeness unverified';
const GERBER_ZIP_NOT_LISTED = 'pinned gerber-zip contents not listed; cannot verify layers';

/** True when a `gerber-zip` file is pinned by the revision. */
function hasPinnedGerberZip(revision: Revision, files: readonly DesignFileRef[]): boolean {
  const pinnedIds = new Set(revision.fileIds);
  return files.some((file) => file.kind === 'gerber-zip' && pinnedIds.has(file.id));
}

/**
 * Combined release readiness: factory-pack gate plus Gerber completeness.
 *
 * Fail-closed: `ok` requires both gates to pass. When `gerberNames` is
 * `undefined` no Gerber check runs (`gerber: null`) and a blocker is
 * always added — the pinned-zip wording when a `gerber-zip` file is
 * pinned (its contents were never listed), otherwise the generic
 * unverified wording. An explicit empty list is checked normally.
 */
export async function evaluatePackReadiness(
  input: PackReadinessInput,
): Promise<PackReadinessResult> {
  const { revision, files, testRuns, gerberNames, layers } = input;

  const factory = await evaluateFactoryPack({ revision, files, testRuns });
  const blockers: string[] = factory.blockers.map((blocker) => `factory: ${blocker}`);

  let gerber: GerberCheckResult | null;
  if (gerberNames === undefined) {
    gerber = null;
    blockers.push(
      `gerber: ${hasPinnedGerberZip(revision, files) ? GERBER_ZIP_NOT_LISTED : GERBER_NOT_PROVIDED}`,
    );
  } else {
    gerber = checkGerberPack(
      [...gerberNames],
      layers === undefined ? undefined : { layers },
    );
    for (const blocker of gerber.blockers) {
      blockers.push(`gerber: ${blocker.code}: ${blocker.message}`);
    }
  }

  const ok = factory.ok && gerber !== null && gerber.ok;
  return { ok, blockers, factory, gerber };
}
