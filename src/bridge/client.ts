// Typed client for packages/local-bridge/bridgeServer.js (local-bridge-v1).
// Route shapes verified against bridgeServer.js source; invents no endpoints.

/** Real default from bridgeServer.js: `process.env.BRIDGE_PORT || 4040`, loopback host. */
export const DEFAULT_BRIDGE_BASE_URL = 'http://127.0.0.1:4040';

export type BridgeErrorCode = 'http' | 'network' | 'unauthorized' | 'forbidden' | 'bad-json' | 'timeout';

export interface BridgeError {
  code: BridgeErrorCode;
  message: string;
  status?: number;
}

export type BridgeResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: BridgeError };

/** GET /api/health — `{ status, bridge, host, tokenRequired }` (public). */
export interface HealthResponse {
  status: string;
  bridge: string;
  host: string;
  tokenRequired: boolean;
}

/** POST /api/request-approval — `{ token, expiresAt }`. */
export interface ApprovalResponse {
  token: string;
  expiresAt: number;
}

/** GET /api/detect-platformio — `reason` present only when unavailable. */
export interface DetectPlatformIOResponse {
  available: boolean;
  version: string | null;
  reason?: string;
}

/** GET /api/list-ports — entries are whatever `pio device list --json-output` emits. */
export interface ListPortsResponse {
  ports: unknown[];
}

/** GET /api/workspace/validate-path — invalid paths arrive as HTTP 403 `{ valid:false, error }`. */
export type ValidatePathResponse =
  | { valid: true; resolved: string }
  | { valid: false; error: string };

/** /api/build and /api/upload operation result. */
export interface OperationResponse {
  operationId: string;
  status: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** /api/workspace/overwrite — `{ success, message }`. */
export interface OverwriteResponse {
  success: boolean;
  message: string;
}

export interface BridgeClientOptions {
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  /** Per-request timeout. Defaults: 30s, and 5 min for build/upload. */
  timeoutMs?: number;
}

export type ProjectPathInput = string | { projectPath?: string };

export interface BridgeClient {
  health(): Promise<BridgeResult<HealthResponse>>;
  requestApproval(): Promise<BridgeResult<ApprovalResponse>>;
  detectPlatformIO(): Promise<BridgeResult<DetectPlatformIOResponse>>;
  listPorts(): Promise<BridgeResult<ListPortsResponse>>;
  validatePath(targetPath: string): Promise<BridgeResult<ValidatePathResponse>>;
  build(input?: ProjectPathInput): Promise<BridgeResult<OperationResponse>>;
  upload(input?: ProjectPathInput): Promise<BridgeResult<OperationResponse>>;
  overwriteWorkspace(): Promise<BridgeResult<OverwriteResponse>>;
}

function projectPathOf(input?: ProjectPathInput): string {
  if (input === undefined) return '.';
  if (typeof input === 'string') return input;
  return input.projectPath ?? '.';
}

function serverErrorMessage(parsed: unknown, status: number): string {
  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    const err = (parsed as { error?: unknown }).error;
    if (typeof err === 'string' && err.length > 0) return err;
  }
  return `Bridge request failed with HTTP ${status}`;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const OPERATION_TIMEOUT_MS = 300_000;

function codeForStatus(status: number): BridgeErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  return 'http';
}

export function createBridgeClient(options: BridgeClientOptions = {}): BridgeClient {
  const baseUrl = (options.baseUrl ?? DEFAULT_BRIDGE_BASE_URL).replace(/\/+$/, '');
  const token = options.token ?? '';
  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));

  async function request<T>(
    path: string,
    init: { method?: string; approvalToken?: string; auth?: boolean; timeoutMs?: number } = {},
  ): Promise<BridgeResult<T>> {
    const headers: Record<string, string> = {};
    // Every operational call sends the session token (bridgeServer.js checks it before routing).
    if (init.auth !== false) headers['X-Hardware-Studio-Token'] = token;
    else if (token) headers['X-Hardware-Studio-Token'] = token;
    if (init.approvalToken) headers['X-Approval-Token'] = init.approvalToken;

    const timeoutMs = init.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, error: { code: 'timeout', message: `Bridge request timed out after ${timeoutMs} ms` } };
      }
      return {
        ok: false,
        error: { code: 'network', message: err instanceof Error ? err.message : String(err) },
      };
    } finally {
      clearTimeout(timer);
    }

    const status = res.status;
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      return {
        ok: false,
        error: { code: 'network', message: err instanceof Error ? err.message : String(err), status },
      };
    }

    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      if (status >= 200 && status < 300) {
        return { ok: false, error: { code: 'bad-json', message: 'Bridge returned a non-JSON response body', status } };
      }
      return {
        ok: false,
        error: {
          code: codeForStatus(status),
          message: text || `Bridge request failed with HTTP ${status}`,
          status,
        },
      };
    }

    if (status >= 200 && status < 300 && text === '') {
      return {
        ok: false,
        error: { code: 'bad-json', message: 'Bridge returned an empty 2xx body; expected JSON', status },
      };
    }

    if (status < 200 || status >= 300) {
      // validate-path reports an invalid path as HTTP 403 with a {valid:false}
      // body that IS the typed answer, not a transport failure.
      if (path.startsWith('/api/workspace/validate-path')) {
        if (parsed && typeof parsed === 'object' && (parsed as { valid?: unknown }).valid === false) {
          return { ok: true, data: parsed as T };
        }
      }
      return {
        ok: false,
        error: {
          code: codeForStatus(status),
          message: serverErrorMessage(parsed, status),
          status,
        },
      };
    }

    return { ok: true, data: parsed as T };
  }

  async function withApproval<T>(
    call: (approvalToken: string) => Promise<BridgeResult<T>>,
  ): Promise<BridgeResult<T>> {
    const approval = await request<ApprovalResponse>('/api/request-approval', { method: 'POST' });
    if (!approval.ok) return approval;
    const approvalToken = (approval.data as ApprovalResponse | null)?.token;
    if (typeof approvalToken !== 'string' || approvalToken.length === 0) {
      return {
        ok: false,
        error: { code: 'bad-json', message: 'Approval response did not contain a token' },
      };
    }
    return call(approvalToken);
  }

  return {
    // Public on the server (checked before the token gate); token sent when configured.
    health: () => request<HealthResponse>('/api/health', { auth: false }),
    requestApproval: () => request<ApprovalResponse>('/api/request-approval', { method: 'POST' }),
    detectPlatformIO: () => request<DetectPlatformIOResponse>('/api/detect-platformio'),
    listPorts: () => request<ListPortsResponse>('/api/list-ports'),
    validatePath: (targetPath: string) =>
      request<ValidatePathResponse>(
        `/api/workspace/validate-path?path=${encodeURIComponent(targetPath)}`,
      ),
    // Server build does not consume an approval token (verified in bridgeServer.js);
    // requesting one would only leave a live token lingering. Call directly.
    build: (input?: ProjectPathInput) =>
      request<OperationResponse>(
        `/api/build?projectPath=${encodeURIComponent(projectPathOf(input))}`,
        { method: 'POST', timeoutMs: options.timeoutMs ?? OPERATION_TIMEOUT_MS },
      ),
    upload: (input?: ProjectPathInput) =>
      withApproval((approvalToken) =>
        request<OperationResponse>(
          `/api/upload?projectPath=${encodeURIComponent(projectPathOf(input))}`,
          { method: 'POST', approvalToken, timeoutMs: options.timeoutMs ?? OPERATION_TIMEOUT_MS },
        ),
      ),
    overwriteWorkspace: () =>
      withApproval((approvalToken) =>
        request<OverwriteResponse>('/api/workspace/overwrite', { method: 'POST', approvalToken }),
      ),
  };
}

export default createBridgeClient;
