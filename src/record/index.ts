export type {
  BomLine,
  Build,
  Change,
  DesignFileKind,
  DesignFileRef,
  GateResult,
  Item,
  Measurement,
  ProductRecord,
  RecordBundle,
  RequiredMeasurement,
  Revision,
  TestProcedure,
  TestRun,
  TestRunVerdict,
  Unit,
} from './types';
export { DESIGN_FILE_KINDS, TEST_RUN_VERDICTS, isGatePassing, makeGateResult } from './types';
export { canonicalJson, isSha256Hex, sha256Hex } from './canonical';
export {
  CanonicalJsonError,
  CryptoUnavailableError,
  FrozenRevisionError,
  RecordSpineError,
  RecordValidationError,
} from './errors';
export type { RecordSpineErrorCode } from './errors';
export {
  assertEditable,
  bomLineKey,
  computeRevisionHash,
  diffRevisions,
  freezeRevision,
  isFrozenRevision,
  renameRevision,
  withBom,
} from './revision';
export type { BomLineChange, FileDiffEntry, RevisionDiff } from './revision';
export { evaluateTestRun, withEvaluatedVerdict } from './testRun';
export type {
  MeasurementFailure,
  TestRunEvaluation,
  TestRunEvaluationInput,
} from './testRun';
export { deserialize, deserializeRecord, serialize, serializeRecord } from './serialize';
export {
  expandRefdes,
  isRevisionDiffEmpty,
  startChange,
  summarizeChange,
  validateChangeForFreeze,
} from './change';
export type { ChangeSummary, StartChangeResult } from './change';
export { describeRevision, summarizeBundle } from './inspect';
export type {
  BundleCounts,
  BundleSummary,
  LatestFrozenSummary,
  RevisionDescription,
  UnitsByFirmware,
  VerdictCounts,
} from './inspect';
