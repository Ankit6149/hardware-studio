import { describe, it, expect, vi } from 'vitest';
import { createBridgeClient, DEFAULT_BRIDGE_BASE_URL } from '../bridge/client';

const TOKEN = 'session-token-abc';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface Call { url: string; method: string; headers: Record<string, string> }

function recordingFetch(handler: (url: string) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return handler(url);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe('bridge client', () => {
  it('uses the real server default port 4040', () => {
    expect(DEFAULT_BRIDGE_BASE_URL).toBe('http://127.0.0.1:4040');
  });

  it('parses health success', async () => {
    const { calls, fetchImpl } = recordingFetch(() =>
      jsonRes({ status: 'ok', bridge: 'local-bridge-v1', host: '127.0.0.1', tokenRequired: true }),
    );
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.health();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.status).toBe('ok');
      expect(res.data.bridge).toBe('local-bridge-v1');
      expect(res.data.tokenRequired).toBe(true);
    }
    expect(calls[0].url).toBe('http://127.0.0.1:4040/api/health');
  });

  it('sends X-Hardware-Studio-Token on operational calls', async () => {
    const { calls, fetchImpl } = recordingFetch((url) => {
      if (url.includes('/api/detect-platformio')) return jsonRes({ available: true, version: '6.1.15' });
      if (url.includes('/api/list-ports')) return jsonRes({ ports: [{ port: 'COM3' }] });
      if (url.includes('/api/workspace/validate-path')) return jsonRes({ valid: true, resolved: 'C:/ws/src/main.cpp' });
      return jsonRes({ error: 'Endpoint not found' }, 404);
    });
    const client = createBridgeClient({ token: TOKEN, fetchImpl, baseUrl: 'http://127.0.0.1:4040/' });

    const detect = await client.detectPlatformIO();
    expect(detect.ok).toBe(true);
    if (detect.ok) expect(detect.data.available).toBe(true);

    const ports = await client.listPorts();
    expect(ports.ok).toBe(true);
    if (ports.ok) expect(ports.data.ports).toHaveLength(1);

    const valid = await client.validatePath('src/main.cpp');
    expect(valid.ok).toBe(true);

    expect(calls).toHaveLength(3);
    for (const c of calls) expect(c.headers['X-Hardware-Studio-Token']).toBe(TOKEN);
    expect(calls[2].url).toContain('/api/workspace/validate-path?path=src%2Fmain.cpp');
  });

  it('builds directly without an approval round-trip (server does not consume one)', async () => {
    const { calls, fetchImpl } = recordingFetch((url) => {
      if (url.includes('/api/build'))
        return jsonRes({ operationId: 'build_1', status: 'Completed', exitCode: 0, stdout: 'OK', stderr: '' });
      return jsonRes({ error: 'Endpoint not found' }, 404);
    });
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.build('myproj');

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.status).toBe('Completed');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/build?projectPath=myproj');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers['X-Hardware-Studio-Token']).toBe(TOKEN);
    expect(calls[0].headers['X-Approval-Token']).toBeUndefined();
  });

  it('obtains approval before upload', async () => {
    const { calls, fetchImpl } = recordingFetch((url) => {
      if (url.includes('/api/request-approval')) return jsonRes({ token: 'token_42', expiresAt: 1 });
      if (url.includes('/api/upload'))
        return jsonRes({ operationId: 'upload_1', status: 'Completed', exitCode: 0, stdout: '', stderr: '' });
      return jsonRes({ error: 'Endpoint not found' }, 404);
    });
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.upload();
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:4040/api/request-approval',
      'http://127.0.0.1:4040/api/upload?projectPath=.',
    ]);
    expect(calls[1].headers['X-Approval-Token']).toBe('token_42');
  });

  it('does not call upload when approval fails', async () => {
    const { calls, fetchImpl } = recordingFetch(() =>
      jsonRes({ error: 'Unauthorized: Invalid or missing X-Hardware-Studio-Token' }, 401),
    );
    const client = createBridgeClient({ token: 'wrong', fetchImpl });
    const res = await client.upload();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('unauthorized');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/api/request-approval');
  });

  it('maps 401 to unauthorized without throwing', async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonRes({ error: 'Unauthorized: Invalid or missing X-Hardware-Studio-Token' }, 401),
    );
    const client = createBridgeClient({ token: 'wrong', fetchImpl });
    const res = await client.detectPlatformIO();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('unauthorized');
      expect(res.error.status).toBe(401);
      expect(res.error.message).toContain('Unauthorized');
    }
  });

  it('returns validatePath 403 {valid:false} as typed data, not a transport failure', async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonRes({ valid: false, error: 'Path traversal outside workspace root rejected.' }, 403),
    );
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.validatePath('../../etc/passwd');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.valid).toBe(false);
      if (!res.data.valid) expect(res.data.error).toContain('traversal');
    }
  });

  it('maps other 403 responses to forbidden without throwing', async () => {
    const { fetchImpl } = recordingFetch(() =>
      jsonRes({ error: 'Approval token expired' }, 403),
    );
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.detectPlatformIO();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('forbidden');
      expect(res.error.status).toBe(403);
    }
  });

  it('maps an aborted request to timeout', async () => {
    const fetchImpl = vi.fn(async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }) as unknown as typeof fetch;
    const client = createBridgeClient({ token: TOKEN, fetchImpl, timeoutMs: 10 });
    const res = await client.health();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('timeout');
  });

  it('treats an empty 2xx body as bad-json, not success', async () => {
    const { fetchImpl } = recordingFetch(() => new Response('', { status: 200 }));
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.health();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('bad-json');
  });

  it('maps fetch throws to network without throwing', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.listPorts();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('network');
      expect(res.error.message).toContain('fetch failed');
    }
  });

  it('maps non-JSON success bodies to bad-json without throwing', async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response('<html>not json</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.health();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('bad-json');
      expect(res.error.status).toBe(200);
    }
  });

  it('requestApproval returns token and expiresAt', async () => {
    const { calls, fetchImpl } = recordingFetch(() => jsonRes({ token: 'token_x', expiresAt: 12345 }));
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.requestApproval();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.token).toBe('token_x');
      expect(res.data.expiresAt).toBe(12345);
    }
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers['X-Hardware-Studio-Token']).toBe(TOKEN);
  });

  it('overwriteWorkspace obtains approval first', async () => {
    const { calls, fetchImpl } = recordingFetch((url) => {
      if (url.includes('/api/request-approval')) return jsonRes({ token: 'token_ow', expiresAt: 1 });
      if (url.includes('/api/workspace/overwrite'))
        return jsonRes({ success: true, message: 'Workspace project overwritten safely.' });
      return jsonRes({ error: 'Endpoint not found' }, 404);
    });
    const client = createBridgeClient({ token: TOKEN, fetchImpl });
    const res = await client.overwriteWorkspace();
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.success).toBe(true);
    expect(calls[1].headers['X-Approval-Token']).toBe('token_ow');
  });
});
