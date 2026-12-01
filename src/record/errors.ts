/**
 * Structured errors for the versioned-record spine.
 *
 * Precision rule: unsupported or invalid input always surfaces as one of
 * these errors with an explicit `blockers` list. No function in this
 * module invents replacement data.
 */

export type RecordSpineErrorCode =
  | 'canonical-json'
  | 'crypto-unavailable'
  | 'frozen-revision'
  | 'validation';

export class RecordSpineError extends Error {
  readonly code: RecordSpineErrorCode;
  readonly blockers: readonly string[];

  constructor(code: RecordSpineErrorCode, message: string, blockers: readonly string[] = [message]) {
    super(message);
    this.name = 'RecordSpineError';
    this.code = code;
    this.blockers = [...blockers];
  }
}

export class CanonicalJsonError extends RecordSpineError {
  constructor(message: string) {
    super('canonical-json', message);
    this.name = 'CanonicalJsonError';
  }
}

export class CryptoUnavailableError extends RecordSpineError {
  constructor(message = 'WebCrypto subtle API is unavailable; cannot compute a real SHA-256 hash') {
    super('crypto-unavailable', message);
    this.name = 'CryptoUnavailableError';
  }
}

export class FrozenRevisionError extends RecordSpineError {
  constructor(revisionId: string) {
    super('frozen-revision', `Revision "${revisionId}" is frozen and cannot be edited`, [
      `revision ${revisionId} is frozen`,
    ]);
    this.name = 'FrozenRevisionError';
  }
}

export class RecordValidationError extends RecordSpineError {
  constructor(blockers: readonly string[]) {
    super('validation', `Record validation failed: ${blockers.join('; ')}`, blockers);
    this.name = 'RecordValidationError';
  }
}
