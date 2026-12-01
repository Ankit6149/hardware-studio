/**
 * Standalone versioned-record spine types.
 *
 * This module deliberately does NOT import the legacy `Project` type
 * (src/types). It is a self-contained record model:
 * ProductRecord -> Revision (freezable, content-hashed) -> Build -> Unit
 * -> TestRun, with DesignFileRef evidence pinned by SHA-256.
 */

export type DesignFileKind =
  | 'gerber-zip'
  | 'drill'
  | 'bom-csv'
  | 'cpl-csv'
  | 'step'
  | 'glb'
  | 'firmware-bin'
  | 'other';

export const DESIGN_FILE_KINDS: readonly DesignFileKind[] = [
  'gerber-zip',
  'drill',
  'bom-csv',
  'cpl-csv',
  'step',
  'glb',
  'firmware-bin',
  'other',
] as const;

export interface DesignFileRef {
  id: string;
  name: string;
  kind: DesignFileKind;
  /** Lowercase hex SHA-256 of the file bytes, 64 chars. */
  sha256: string;
  sizeBytes: number;
  sourceTool?: string;
  sourceVersion?: string;
}

export interface ProductRecord {
  id: string;
  name: string;
  description?: string;
  /** ISO-8601 timestamp. */
  createdAt: string;
  tags?: string[];
}

/** A catalogued part a BOM line may resolve to. */
export interface Item {
  id: string;
  productId: string;
  mpn: string;
  manufacturer?: string;
  description?: string;
  package?: string;
  value?: string;
}

export interface BomLine {
  /** Reference designator(s) as written on the BOM, e.g. "R1" or "R1,R2". */
  refdes: string;
  mpn: string;
  quantity: number;
  manufacturer?: string;
  description?: string;
  package?: string;
  value?: string;
  notes?: string;
  doNotPopulate?: boolean;
}

export interface Revision {
  id: string;
  productId: string;
  name: string;
  parentRevisionId?: string;
  fileIds: string[];
  bom: BomLine[];
  firmwareTag?: string;
  /** ISO-8601 timestamp set only by freezeRevision. Absent = draft. */
  frozenAt?: string;
  /**
   * Hex SHA-256 over the canonical revision content. Empty string while
   * the revision is an unfrozen draft; set exactly once at freeze time.
   */
  hash: string;
}

export interface Change {
  id: string;
  productId: string;
  fromRevisionId?: string;
  toRevisionId?: string;
  title: string;
  description?: string;
  author?: string;
  /** ISO-8601 timestamp. */
  createdAt: string;
}

export interface Build {
  id: string;
  productId: string;
  revisionId: string;
  name?: string;
  quantity?: number;
  startedAt?: string;
  completedAt?: string;
  notes?: string;
}

export interface Unit {
  serial: string;
  buildId: string;
  firmwareHash?: string;
  notes?: string;
}

export interface RequiredMeasurement {
  name: string;
  unit: string;
  min?: number;
  max?: number;
}

export interface TestProcedure {
  id: string;
  productId?: string;
  name: string;
  version?: string;
  steps?: string[];
  requiredMeasurements?: RequiredMeasurement[];
}

export interface Measurement {
  name: string;
  value: number;
  unit: string;
  min?: number;
  max?: number;
}

export type TestRunVerdict = 'pass' | 'fail' | 'blocked';

export const TEST_RUN_VERDICTS: readonly TestRunVerdict[] = ['pass', 'fail', 'blocked'] as const;

export interface TestRun {
  id?: string;
  unitSerial: string;
  revisionId: string;
  firmwareHash: string;
  procedureId: string;
  measurements: Measurement[];
  evidenceFileIds: string[];
  verdict: TestRunVerdict;
}

/** A gate passes iff `blockers` is empty. Blockers are human-readable reasons. */
export interface GateResult {
  blockers: string[];
}

export function isGatePassing(gate: GateResult): boolean {
  return gate.blockers.length === 0;
}

export function makeGateResult(blockers: readonly string[]): GateResult {
  return { blockers: [...blockers] };
}

/** Versioned aggregate that serialize/deserialize round-trips losslessly. */
export interface RecordBundle {
  version: 1;
  product: ProductRecord;
  items: Item[];
  files: DesignFileRef[];
  revisions: Revision[];
  changes: Change[];
  builds: Build[];
  units: Unit[];
  procedures: TestProcedure[];
  testRuns: TestRun[];
}
