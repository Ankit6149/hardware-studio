import { canonicalJson } from './canonical';
import { RecordValidationError } from './errors';
import { DESIGN_FILE_KINDS, TEST_RUN_VERDICTS } from './types';
import type { RecordBundle } from './types';

/**
 * Lossless serialize/deserialize for RecordBundle.
 *
 * serialize emits canonical JSON (sorted keys), so equal bundles produce
 * byte-identical strings. deserialize validates the parsed value field by
 * field and returns it as parsed — it never rebuilds objects from a
 * known-field list, so every field present in the input (including fields
 * this version does not know) survives the round trip. Anything missing
 * or malformed is reported as a RecordValidationError listing every
 * blocker; no defaults are invented.
 */
export function serializeRecord(bundle: RecordBundle): string {
  const blockers = validateBundle(bundle);
  if (blockers.length > 0) throw new RecordValidationError(blockers);
  return canonicalJson(bundle);
}

export function deserializeRecord(json: string): RecordBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    throw new RecordValidationError(['input is not valid JSON']);
  }
  const blockers = validateBundle(parsed);
  if (blockers.length > 0) throw new RecordValidationError(blockers);
  return parsed as RecordBundle;
}

/** Generic aliases matching the serialize/deserialize naming of the spec. */
export const serialize = serializeRecord;
export const deserialize = deserializeRecord;

// ---------------------------------------------------------------------------
// Validation (collects every blocker; never rewrites the value)
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(
  obj: Record<string, unknown>,
  field: string,
  path: string,
  blockers: string[],
  opts: { nonEmpty?: boolean } = {},
): void {
  const value: unknown = obj[field];
  if (typeof value !== 'string') {
    blockers.push(`${path}.${field} must be a string`);
  } else if (opts.nonEmpty === true && value.trim() === '') {
    blockers.push(`${path}.${field} must not be empty`);
  }
}

function optionalString(obj: Record<string, unknown>, field: string, path: string, blockers: string[]): void {
  const value: unknown = obj[field];
  if (value !== undefined && typeof value !== 'string') {
    blockers.push(`${path}.${field} must be a string when present`);
  }
}

function requireFiniteNumber(obj: Record<string, unknown>, field: string, path: string, blockers: string[]): void {
  const value: unknown = obj[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    blockers.push(`${path}.${field} must be a finite number`);
  }
}

function optionalFiniteNumber(obj: Record<string, unknown>, field: string, path: string, blockers: string[]): void {
  const value: unknown = obj[field];
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
    blockers.push(`${path}.${field} must be a finite number when present`);
  }
}

function stringArray(value: unknown, path: string, blockers: string[]): void {
  if (!Array.isArray(value)) {
    blockers.push(`${path} must be an array of strings`);
    return;
  }
  value.forEach((entry: unknown, index: number) => {
    if (typeof entry !== 'string') blockers.push(`${path}[${index}] must be a string`);
  });
}

function objectArray(
  value: unknown,
  path: string,
  blockers: string[],
  validateEntry: (entry: Record<string, unknown>, entryPath: string) => void,
): void {
  if (!Array.isArray(value)) {
    blockers.push(`${path} must be an array`);
    return;
  }
  value.forEach((entry: unknown, index: number) => {
    const entryPath = `${path}[${index}]`;
    if (!isPlainObject(entry)) {
      blockers.push(`${entryPath} must be an object`);
    } else {
      validateEntry(entry, entryPath);
    }
  });
}

export function validateBundle(value: unknown): string[] {
  const blockers: string[] = [];
  if (!isPlainObject(value)) return ['bundle must be an object'];

  if (value.version !== 1) blockers.push('bundle.version must be 1');

  const product: unknown = value.product;
  if (!isPlainObject(product)) {
    blockers.push('bundle.product must be an object');
  } else {
    requireString(product, 'id', 'product', blockers, { nonEmpty: true });
    requireString(product, 'name', 'product', blockers, { nonEmpty: true });
    requireString(product, 'createdAt', 'product', blockers, { nonEmpty: true });
    optionalString(product, 'description', 'product', blockers);
    if (product.tags !== undefined) stringArray(product.tags, 'product.tags', blockers);
  }

  objectArray(value.items, 'items', blockers, (item, path) => {
    requireString(item, 'id', path, blockers, { nonEmpty: true });
    requireString(item, 'productId', path, blockers, { nonEmpty: true });
    requireString(item, 'mpn', path, blockers, { nonEmpty: true });
    optionalString(item, 'manufacturer', path, blockers);
    optionalString(item, 'description', path, blockers);
    optionalString(item, 'package', path, blockers);
    optionalString(item, 'value', path, blockers);
  });

  objectArray(value.files, 'files', blockers, (file, path) => {
    requireString(file, 'id', path, blockers, { nonEmpty: true });
    requireString(file, 'name', path, blockers, { nonEmpty: true });
    if (typeof file.kind !== 'string' || !(DESIGN_FILE_KINDS as readonly string[]).includes(file.kind)) {
      blockers.push(`${path}.kind must be one of: ${DESIGN_FILE_KINDS.join(', ')}`);
    }
    requireString(file, 'sha256', path, blockers, { nonEmpty: true });
    requireFiniteNumber(file, 'sizeBytes', path, blockers);
    if (typeof file.sizeBytes === 'number' && file.sizeBytes < 0) {
      blockers.push(`${path}.sizeBytes must not be negative`);
    }
    optionalString(file, 'sourceTool', path, blockers);
    optionalString(file, 'sourceVersion', path, blockers);
  });

  objectArray(value.revisions, 'revisions', blockers, (revision, path) => {
    requireString(revision, 'id', path, blockers, { nonEmpty: true });
    requireString(revision, 'productId', path, blockers, { nonEmpty: true });
    requireString(revision, 'name', path, blockers, { nonEmpty: true });
    optionalString(revision, 'parentRevisionId', path, blockers);
    stringArray(revision.fileIds, `${path}.fileIds`, blockers);
    objectArray(revision.bom, `${path}.bom`, blockers, (line, linePath) => {
      requireString(line, 'refdes', linePath, blockers, { nonEmpty: true });
      requireString(line, 'mpn', linePath, blockers, { nonEmpty: true });
      requireFiniteNumber(line, 'quantity', linePath, blockers);
      optionalString(line, 'manufacturer', linePath, blockers);
      optionalString(line, 'description', linePath, blockers);
      optionalString(line, 'package', linePath, blockers);
      optionalString(line, 'value', linePath, blockers);
      optionalString(line, 'notes', linePath, blockers);
      if (line.doNotPopulate !== undefined && typeof line.doNotPopulate !== 'boolean') {
        blockers.push(`${linePath}.doNotPopulate must be a boolean when present`);
      }
    });
    optionalString(revision, 'firmwareTag', path, blockers);
    optionalString(revision, 'frozenAt', path, blockers);
    requireString(revision, 'hash', path, blockers);
    if (
      typeof revision.frozenAt === 'string' &&
      (typeof revision.hash !== 'string' || revision.hash.trim() === '')
    ) {
      blockers.push(`${path} is frozen (frozenAt set) but has an empty hash`);
    }
  });

  objectArray(value.changes, 'changes', blockers, (change, path) => {
    requireString(change, 'id', path, blockers, { nonEmpty: true });
    requireString(change, 'productId', path, blockers, { nonEmpty: true });
    requireString(change, 'title', path, blockers, { nonEmpty: true });
    requireString(change, 'createdAt', path, blockers, { nonEmpty: true });
    optionalString(change, 'fromRevisionId', path, blockers);
    optionalString(change, 'toRevisionId', path, blockers);
    optionalString(change, 'description', path, blockers);
    optionalString(change, 'author', path, blockers);
  });

  objectArray(value.builds, 'builds', blockers, (build, path) => {
    requireString(build, 'id', path, blockers, { nonEmpty: true });
    requireString(build, 'productId', path, blockers, { nonEmpty: true });
    requireString(build, 'revisionId', path, blockers, { nonEmpty: true });
    optionalString(build, 'name', path, blockers);
    optionalFiniteNumber(build, 'quantity', path, blockers);
    optionalString(build, 'startedAt', path, blockers);
    optionalString(build, 'completedAt', path, blockers);
    optionalString(build, 'notes', path, blockers);
  });

  objectArray(value.units, 'units', blockers, (unit, path) => {
    requireString(unit, 'serial', path, blockers, { nonEmpty: true });
    requireString(unit, 'buildId', path, blockers, { nonEmpty: true });
    optionalString(unit, 'firmwareHash', path, blockers);
    optionalString(unit, 'notes', path, blockers);
  });

  objectArray(value.procedures, 'procedures', blockers, (procedure, path) => {
    requireString(procedure, 'id', path, blockers, { nonEmpty: true });
    requireString(procedure, 'name', path, blockers, { nonEmpty: true });
    optionalString(procedure, 'productId', path, blockers);
    optionalString(procedure, 'version', path, blockers);
    if (procedure.steps !== undefined) stringArray(procedure.steps, `${path}.steps`, blockers);
    if (procedure.requiredMeasurements !== undefined) {
      objectArray(procedure.requiredMeasurements, `${path}.requiredMeasurements`, blockers, (req, reqPath) => {
        requireString(req, 'name', reqPath, blockers, { nonEmpty: true });
        requireString(req, 'unit', reqPath, blockers);
        optionalFiniteNumber(req, 'min', reqPath, blockers);
        optionalFiniteNumber(req, 'max', reqPath, blockers);
      });
    }
  });

  objectArray(value.testRuns, 'testRuns', blockers, (run, path) => {
    optionalString(run, 'id', path, blockers);
    requireString(run, 'unitSerial', path, blockers);
    requireString(run, 'revisionId', path, blockers);
    requireString(run, 'firmwareHash', path, blockers);
    requireString(run, 'procedureId', path, blockers);
    objectArray(run.measurements, `${path}.measurements`, blockers, (measurement, mPath) => {
      requireString(measurement, 'name', mPath, blockers);
      requireFiniteNumber(measurement, 'value', mPath, blockers);
      requireString(measurement, 'unit', mPath, blockers);
      optionalFiniteNumber(measurement, 'min', mPath, blockers);
      optionalFiniteNumber(measurement, 'max', mPath, blockers);
    });
    stringArray(run.evidenceFileIds, `${path}.evidenceFileIds`, blockers);
    if (typeof run.verdict !== 'string' || !(TEST_RUN_VERDICTS as readonly string[]).includes(run.verdict)) {
      blockers.push(`${path}.verdict must be one of: ${TEST_RUN_VERDICTS.join(', ')}`);
    }
  });

  return blockers;
}
