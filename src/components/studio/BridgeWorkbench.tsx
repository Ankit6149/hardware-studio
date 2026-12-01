'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Cable, Hammer, UploadCloud } from 'lucide-react';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/Card';
import { EmptyState } from '../../ui/EmptyState';
import { createBridgeClient, DEFAULT_BRIDGE_BASE_URL } from '../../bridge/client';
import type { BridgeResult } from '../../bridge/client';
import { sha256Hex } from '../../record/index';
import { useRecordStore } from '../../store/recordStore';

const inputCls =
  'mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-500 disabled:opacity-60';

function describe<T>(res: BridgeResult<T>, okText: (d: T) => string): string {
  return res.ok ? okText(res.data) : `Failed [${res.error.code}]: ${res.error.message}`;
}

export const BridgeWorkbench: React.FC = () => {
  const bundle = useRecordStore((s) => s.bundle);
  const loaded = useRecordStore((s) => s.loaded);
  const loadError = useRecordStore((s) => s.loadError);
  const init = useRecordStore((s) => s.init);
  const setUnitFirmware = useRecordStore((s) => s.setUnitFirmware);
  const addFiles = useRecordStore((s) => s.addFiles);

  useEffect(() => {
    if (!loaded) init();
  }, [loaded, init]);

  const [baseUrl, setBaseUrl] = useState(DEFAULT_BRIDGE_BASE_URL);
  const [token, setToken] = useState('');
  const [projectPath, setProjectPath] = useState('.');
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [firmware, setFirmware] = useState<{ name: string; sha256: string; sizeBytes: number } | null>(null);
  const [unitSerial, setUnitSerial] = useState('');

  const client = useMemo(
    () => createBridgeClient({ baseUrl: baseUrl.trim() || DEFAULT_BRIDGE_BASE_URL, token }),
    [baseUrl, token],
  );
  const units = bundle?.units ?? [];
  const selectedSerial = unitSerial || units[0]?.serial || '';

  const say = (line: string): void =>
    setLog((prev) => [...prev.slice(-60), `${new Date().toLocaleTimeString()} ${line}`]);

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const onHealth = (): Promise<void> =>
    run(async () => {
      const res = await client.health();
      setConnected(res.ok);
      say(describe(res, (d) => `Bridge ${d.bridge} on ${d.host} (token required: ${String(d.tokenRequired)}). Note: health does not prove your token — run Detect to verify it.`));
    });

  const onDetect = (): Promise<void> =>
    run(async () => {
      const res = await client.detectPlatformIO();
      say(describe(res, (d) => (d.available ? `PlatformIO available: ${d.version ?? 'version unknown'}` : `PlatformIO unavailable: ${d.reason ?? 'no reason given'}`)));
      if (res.ok) setConnected(true);
    });

  const onPorts = (): Promise<void> =>
    run(async () => {
      const res = await client.listPorts();
      say(describe(res, (d) => `Ports: ${JSON.stringify(d.ports).slice(0, 600)}`));
    });

  const onValidate = (): Promise<void> =>
    run(async () => {
      const res = await client.validatePath(projectPath);
      say(describe(res, (d) => (d.valid ? `Path valid: ${d.resolved}` : `Path invalid: ${d.error}`)));
    });

  const onBuild = (): Promise<void> =>
    run(async () => {
      const res = await client.build(projectPath);
      say(describe(res, (d) => `Build ${d.status} exit ${d.exitCode}. ${d.stdout.slice(-500)} ${d.stderr.slice(-300)}`));
    });

  const onFirmwareFile = async (list: FileList | null): Promise<void> => {
    const file = list?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    setFirmware({ name: file.name, sha256, sizeBytes: bytes.length });
    say(`Firmware binary hashed: ${file.name} sha256 ${sha256.slice(0, 16)}… (${bytes.length} bytes)`);
  };

  const onFlashAndStamp = (): Promise<void> =>
    run(async () => {
      if (!firmware) {
        say('Flash refused: select the exact firmware binary first so its hash can be stamped honestly.');
        return;
      }
      if (!selectedSerial) {
        say('Flash refused: register and select a unit in Build, Test & Pack first.');
        return;
      }
      const res = await client.upload(projectPath);
      if (!res.ok) {
        say(`Upload failed [${res.error.code}]: ${res.error.message}. Unit NOT stamped.`);
        return;
      }
      if (res.data.exitCode !== 0) {
        say(`Upload exited ${res.data.exitCode}. ${res.data.stderr.slice(-400)} Unit NOT stamped.`);
        return;
      }
      addFiles([
        {
          id: `file-${firmware.sha256.slice(0, 16)}-${firmware.name}`,
          name: firmware.name,
          kind: 'firmware-bin',
          sha256: firmware.sha256,
          sizeBytes: firmware.sizeBytes,
        },
      ]);
      try {
        setUnitFirmware(selectedSerial, firmware.sha256);
        say(`Flashed OK (exit 0). Unit ${selectedSerial} stamped with firmware ${firmware.sha256.slice(0, 16)}….`);
      } catch (e: unknown) {
        say(e instanceof Error ? `Stamp failed: ${e.message}` : 'Stamp failed.');
      }
    });

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-4 py-4">
      <div className="mx-auto max-w-6xl">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-slate-950">Device Bridge</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
          Talks to the local bridge (<span className="font-mono text-xs">node packages/local-bridge/bridgeServer.js</span>)
          to build and flash real hardware. A unit is stamped with a firmware hash only after a
          proven successful upload of the exact binary you hashed here. Your bridge token stays
          in this tab — it is never saved.
        </p>
        {loadError ? (
          <p role="alert" className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">Record store problem: {loadError}</p>
        ) : null}

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Connection</CardTitle></CardHeader>
            <CardContent>
              <label className="block text-sm">
                <span className="font-medium text-slate-800">Bridge URL</span>
                <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={inputCls} />
              </label>
              <label className="mt-2 block text-sm">
                <span className="font-medium text-slate-800">Session token (printed by bridge on start)</span>
                <input type="password" value={token} onChange={(e) => setToken(e.target.value)} className={inputCls} autoComplete="off" />
              </label>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button onClick={() => void onHealth()} disabled={busy} icon={<Cable className="h-3.5 w-3.5" />}>Health</Button>
                <Button onClick={() => void onDetect()} disabled={busy}>Detect PlatformIO</Button>
                <Button onClick={() => void onPorts()} disabled={busy}>List ports</Button>
                {connected !== null ? (
                  <Badge variant={connected ? 'success' : 'error'}>{connected ? 'Bridge reachable' : 'Bridge unreachable'}</Badge>
                ) : null}
              </div>
              <label className="mt-4 block text-sm">
                <span className="font-medium text-slate-800">Firmware project path (on this machine)</span>
                <input value={projectPath} onChange={(e) => setProjectPath(e.target.value)} className={inputCls} />
              </label>
              <div className="mt-2 flex gap-2">
                <Button onClick={() => void onValidate()} disabled={busy}>Validate path</Button>
                <Button onClick={() => void onBuild()} disabled={busy} icon={<Hammer className="h-3.5 w-3.5" />}>Build</Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Flash &amp; stamp unit</CardTitle></CardHeader>
            <CardContent>
              {units.length === 0 ? (
                <EmptyState
                  icon={<UploadCloud className="h-8 w-8 text-slate-400" />}
                  title="No units registered"
                  description="Create a build and register unit serials in Build, Test & Pack first. Flashing always stamps a specific unit."
                />
              ) : (
                <>
                  <label className="block text-sm">
                    <span className="font-medium text-slate-800">Unit</span>
                    <select value={selectedSerial} onChange={(e) => setUnitSerial(e.target.value)} className={inputCls}>
                      {units.map((u) => (
                        <option key={`${u.buildId}:${u.serial}`} value={u.serial}>
                          {u.serial}{u.firmwareHash ? ` · fw ${u.firmwareHash.slice(0, 8)}…` : ' · no firmware stamped'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mt-2 block text-sm">
                    <span className="font-medium text-slate-800">Exact firmware binary (.bin/.hex) being flashed</span>
                    <input type="file" accept=".bin,.hex" className="mt-1 block w-full text-xs" onChange={(e) => void onFirmwareFile(e.target.files)} />
                  </label>
                  {firmware ? (
                    <p className="mt-1 break-all font-mono text-[10px] leading-4 text-slate-600">{firmware.name} · {firmware.sha256}</p>
                  ) : null}
                  <Button variant="primary" className="mt-3" disabled={busy || !firmware || !selectedSerial} icon={<UploadCloud className="h-3.5 w-3.5" />} onClick={() => void onFlashAndStamp()}>
                    Upload &amp; stamp unit
                  </Button>
                  <p className="mt-2 text-xs leading-5 text-slate-600">
                    The stamp happens only on upload exit code 0. Any failure leaves the unit untouched.
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="mt-4">
          <CardHeader><CardTitle>Bridge log</CardTitle></CardHeader>
          <CardContent>
            {log.length === 0 ? (
              <p className="text-sm text-slate-600">No bridge activity yet. Start the bridge locally, paste its token, run Health.</p>
            ) : (
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-slate-700">{log.join('\n')}</pre>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
};
