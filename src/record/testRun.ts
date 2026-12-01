import { isSha256Hex } from './canonical';
import { makeGateResult } from './types';
import type { GateResult, Measurement, TestRun, TestRunVerdict } from './types';

/**
 * Input to evaluation. A stored TestRun satisfies this structurally; any
 * pre-existing `verdict` on the input is ignored — the verdict is always
 * re-derived from measurements and evidence, never trusted.
 */
export interface TestRunEvaluationInput {
  unitSerial: string;
  revisionId: string;
  firmwareHash: string;
  procedureId: string;
  measurements: Measurement[];
  evidenceFileIds: string[];
}

export interface MeasurementFailure {
  name: string;
  reason: string;
}

export interface TestRunEvaluation {
  verdict: TestRunVerdict;
  /** Reasons the run cannot be judged at all. Any blocker => 'blocked'. */
  blockers: string[];
  /** Measurements that were judged and failed. Non-empty => 'fail'. */
  failures: MeasurementFailure[];
  /** Blockers as a GateResult (passing iff there are no blockers). */
  gate: GateResult;
}

/**
 * Derives a test-run verdict. Auto-pass is impossible by construction:
 * - Missing/blank unitSerial, revisionId, procedureId or a missing /
 *   malformed firmwareHash => 'blocked'.
 * - No evidenceFileIds => 'blocked', never 'pass'.
 * - Empty measurements => 'blocked'.
 * - No measurement carries a min/max criterion => 'blocked' (there is
 *   nothing that could have passed).
 * Blockers take precedence over failures: an unjudgeable run is 'blocked'
 * even if a measurement also happens to be out of range. Only a run with
 * identity, evidence, and every bounded measurement inside its inclusive
 * [min, max] range earns 'pass'.
 */
export function evaluateTestRun(input: TestRunEvaluationInput): TestRunEvaluation {
  const blockers: string[] = [];
  const failures: MeasurementFailure[] = [];

  if (input.unitSerial.trim() === '') blockers.push('unitSerial is missing');
  if (input.revisionId.trim() === '') blockers.push('revisionId is missing');
  if (input.procedureId.trim() === '') blockers.push('procedureId is missing');
  if (input.firmwareHash.trim() === '') {
    blockers.push('firmwareHash is missing');
  } else if (!isSha256Hex(input.firmwareHash)) {
    blockers.push('firmwareHash is not a 64-char hex SHA-256 digest');
  }
  if (input.evidenceFileIds.length === 0) {
    blockers.push('no evidence files attached; a run without evidence cannot pass');
  }

  if (input.measurements.length === 0) {
    blockers.push('no measurements recorded');
  } else {
    let hasCriterion = false;
    for (const measurement of input.measurements) {
      const name = measurement.name.trim() === '' ? '(unnamed)' : measurement.name;
      if (measurement.name.trim() === '') {
        failures.push({ name, reason: 'measurement has no name' });
      }
      if (!Number.isFinite(measurement.value)) {
        failures.push({ name, reason: `value is not finite (${String(measurement.value)})` });
        continue;
      }
      const { min, max, value } = measurement;
      if (min !== undefined && !Number.isFinite(min)) {
        failures.push({ name, reason: 'min bound is not finite' });
      }
      if (max !== undefined && !Number.isFinite(max)) {
        failures.push({ name, reason: 'max bound is not finite' });
      }
      if (min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max) && min > max) {
        failures.push({ name, reason: `min (${String(min)}) is greater than max (${String(max)})` });
      }
      if (min !== undefined || max !== undefined) hasCriterion = true;
      if (min !== undefined && Number.isFinite(min) && value < min) {
        failures.push({
          name,
          reason: `value ${String(value)} ${measurement.unit} is below min ${String(min)} ${measurement.unit}`,
        });
      }
      if (max !== undefined && Number.isFinite(max) && value > max) {
        failures.push({
          name,
          reason: `value ${String(value)} ${measurement.unit} is above max ${String(max)} ${measurement.unit}`,
        });
      }
    }
    if (!hasCriterion) {
      blockers.push('no measurement defines a min/max pass criterion');
    }
  }

  const verdict: TestRunVerdict = blockers.length > 0 ? 'blocked' : failures.length > 0 ? 'fail' : 'pass';
  return { verdict, blockers, failures, gate: makeGateResult(blockers) };
}

/**
 * Returns a new TestRun whose verdict is the evaluated verdict. The
 * input's stored verdict is replaced, never trusted.
 */
export function withEvaluatedVerdict(run: TestRun): TestRun {
  const evaluation = evaluateTestRun(run);
  return {
    ...run,
    measurements: run.measurements.map((measurement) => ({ ...measurement })),
    evidenceFileIds: [...run.evidenceFileIds],
    verdict: evaluation.verdict,
  };
}
