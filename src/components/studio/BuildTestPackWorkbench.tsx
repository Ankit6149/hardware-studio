'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Hammer, PackageCheck } from 'lucide-react';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/Card';
import { EmptyState } from '../../ui/EmptyState';
import { useRecordStore } from '../../store/recordStore';
import { evaluatePackReadiness } from '../../release/packReadiness';
import type { PackReadinessResult } from '../../release/packReadiness';
import { isSha256Hex, sha256Hex } from '../../record/index';
import { startChange, summarizeChange, validateChangeForFreeze } from '../../record/change';
import type { DesignFileRef } from '../../record/index';

function newId(prefix: string): string {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? String(Date.now())}`;
}

const inputCls =
  'mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-500 disabled:opacity-60';

export const BuildTestPackWorkbench: React.FC = () => {
  const bundle = useRecordStore((s) => s.bundle);
  const loaded = useRecordStore((s) => s.loaded);
  const loadError = useRecordStore((s) => s.loadError);
  const init = useRecordStore((s) => s.init);
  const addBuild = useRecordStore((s) => s.addBuild);
  const addUnit = useRecordStore((s) => s.addUnit);
  const addProcedure = useRecordStore((s) => s.addProcedure);
  const addFiles = useRecordStore((s) => s.addFiles);
  const recordTestRun = useRecordStore((s) => s.recordTestRun);
  const addChange = useRecordStore((s) => s.addChange);
  const addDraftRevision = useRecordStore((s) => s.addDraftRevision);

  useEffect(() => {
    if (!loaded) init();
  }, [loaded, init]);

  const frozenRevisions = useMemo(
    () => (bundle?.revisions ?? []).filter((r) => r.frozenAt !== undefined),
    [bundle],
  );
  const [selectedRevisionId, setSelectedRevisionId] = useState<string>('');
  const revision =
    frozenRevisions.find((r) => r.id === selectedRevisionId) ?? frozenRevisions[0] ?? null;

  const builds = useMemo(
    () => (bundle?.builds ?? []).filter((b) => !revision || b.revisionId === revision.id),
    [bundle, revision],
  );
  const procedures = bundle?.procedures ?? [];
  const runsForRevision = useMemo(
    () => (bundle?.testRuns ?? []).filter((r) => revision && r.revisionId === revision.id),
    [bundle, revision],
  );

  const [changeTitle, setChangeTitle] = useState('');
  const [changeDescription, setChangeDescription] = useState('');
  const [buildName, setBuildName] = useState('EVT build 1');
  const [unitSerial, setUnitSerial] = useState('');
  const [unitBuildId, setUnitBuildId] = useState('');
  const [procedureName, setProcedureName] = useState('');
  const [runUnit, setRunUnit] = useState('');
  const [runProcedureId, setRunProcedureId] = useState('');
  const [firmwareHash, setFirmwareHash] = useState('');
  const [mName, setMName] = useState('Supply voltage');
  const [mValue, setMValue] = useState('');
  const [mUnit, setMUnit] = useState('V');
  const [mMin, setMMin] = useState('');
  const [mMax, setMMax] = useState('');
  const [evidenceRef, setEvidenceRef] = useState<DesignFileRef | null>(null);
  const [gerberNames, setGerberNames] = useState('');
  const [readiness, setReadiness] = useState<PackReadinessResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedBuildId = unitBuildId || builds[0]?.id || '';
  const unitsForRevision = useMemo(() => {
    const buildIds = new Set(builds.map((b) => b.id));
    return (bundle?.units ?? []).filter((u) => buildIds.has(u.buildId));
  }, [bundle, builds]);

  const fail = (e: unknown, prefix: string): void =>
    setMessage(e instanceof Error ? `${prefix}: ${e.message}` : prefix);

  const onCreateBuild = (): void => {
    if (!bundle || !revision) return;
    setMessage(null);
    try {
      addBuild({
        id: newId('build'),
        productId: bundle.product.id,
        revisionId: revision.id,
        name: buildName.trim() || 'Unnamed build',
        startedAt: new Date().toISOString(),
      });
      setMessage('Build created. Register its units next.');
    } catch (e: unknown) {
      fail(e, 'Build failed');
    }
  };

  const onAddUnit = (): void => {
    if (!selectedBuildId || unitSerial.trim() === '') return;
    setMessage(null);
    try {
      addUnit({ serial: unitSerial.trim(), buildId: selectedBuildId });
      setUnitSerial('');
    } catch (e: unknown) {
      fail(e, 'Unit rejected');
    }
  };

  const onAddProcedure = (): void => {
    if (!bundle || procedureName.trim() === '') return;
    addProcedure({ id: newId('proc'), productId: bundle.product.id, name: procedureName.trim() });
    setProcedureName('');
  };

  const onEvidence = async (list: FileList | null): Promise<void> => {
    const file = list?.[0];
    if (!file) return;
    setMessage(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      const ref: DesignFileRef = {
        id: `file-${sha256.slice(0, 16)}-${file.name}`,
        name: file.name,
        kind: 'other',
        sha256,
        sizeBytes: bytes.length,
      };
      addFiles([ref]);
      setEvidenceRef(ref);
    } catch (e: unknown) {
      fail(e, 'Evidence read failed');
    }
  };

  const onRecordRun = (): void => {
    if (!revision) return;
    setMessage(null);
    const value = Number(mValue);
    if (mValue.trim() === '' || !Number.isFinite(value)) {
      setMessage('Test run rejected: measurement value must be a number.');
      return;
    }
    if (!isSha256Hex(firmwareHash.trim())) {
      setMessage('Test run will be BLOCKED: firmware hash is not a 64-char SHA-256. Fix it or record anyway to see the blocked verdict.');
    }
    const measurement = {
      name: mName.trim(),
      value,
      unit: mUnit.trim(),
      ...(mMin.trim() !== '' && Number.isFinite(Number(mMin)) ? { min: Number(mMin) } : {}),
      ...(mMax.trim() !== '' && Number.isFinite(Number(mMax)) ? { max: Number(mMax) } : {}),
    };
    try {
      recordTestRun({
        id: newId('run'),
        unitSerial: runUnit,
        revisionId: revision.id,
        firmwareHash: firmwareHash.trim(),
        procedureId: runProcedureId || procedures[0]?.id || '',
        measurements: [measurement],
        evidenceFileIds: evidenceRef ? [evidenceRef.id] : [],
      });
      setMessage('Test run recorded. Verdict was derived by the gate — check the list below.');
    } catch (e: unknown) {
      fail(e, 'Test run failed');
    }
  };

  const onEvaluatePack = async (): Promise<void> => {
    if (!bundle || !revision) return;
    setBusy(true);
    setMessage(null);
    try {
      const files = bundle.files.filter((f) => revision.fileIds.includes(f.id));
      const names = gerberNames.split('\n').map((n) => n.trim()).filter((n) => n !== '');
      setReadiness(
        await evaluatePackReadiness({
          revision,
          files,
          testRuns: bundle.testRuns,
          gerberNames: names,
        }),
      );
    } catch (e: unknown) {
      fail(e, 'Pack evaluation failed');
    } finally {
      setBusy(false);
    }
  };

  const onDownloadManifest = (): void => {
    if (!readiness?.factory.manifest) return;
    const blob = new Blob([JSON.stringify(readiness.factory.manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `factory-manifest-${revision?.name ?? 'revision'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const verdictBadge = (v: string): 'success' | 'error' | 'warning' =>
    v === 'pass' ? 'success' : v === 'fail' ? 'error' : 'warning';

  const onStartChange = (): void => {
    if (!bundle || !revision) return;
    setMessage(null);
    try {
      const newRevisionId = newId('rev');
      const change = {
        id: newId('chg'),
        productId: revision.productId,
        fromRevisionId: revision.id,
        toRevisionId: newRevisionId,
        title: changeTitle.trim(),
        ...(changeDescription.trim() !== '' ? { description: changeDescription.trim() } : {}),
        createdAt: new Date().toISOString(),
      };
      const { draft } = startChange(revision, change, newRevisionId);
      addChange(change);
      addDraftRevision(draft);
      setChangeTitle('');
      setChangeDescription('');
      setMessage(`Change started. Draft ${draft.name} created from ${revision.name}; edit its BOM in Import & Freeze flow later — the gate below blocks a no-op freeze.`);
    } catch (e: unknown) {
      fail(e, 'Change rejected');
    }
  };

  const changes = bundle?.changes ?? [];

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-4 py-4">
      <div className="mx-auto max-w-6xl">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-slate-950">Build, Test &amp; Pack</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
          Create physical builds against a frozen revision, register each unit by serial, record
          test evidence per unit, and evaluate the factory pack. Verdicts are derived by the
          gate — a run without evidence or a pass criterion is blocked, never passed. Everything
          persists in this browser.
        </p>
        {loadError ? (
          <p role="alert" className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">Record store problem: {loadError}</p>
        ) : null}
        {message ? <p aria-live="polite" className="mt-3 text-sm text-slate-700">{message}</p> : null}

        {frozenRevisions.length === 0 ? (
          <EmptyState
            icon={<Hammer className="h-8 w-8 text-slate-400" />}
            title="No frozen revision"
            description="Freeze a revision in Import & Freeze first. Builds can only be created against frozen, hash-pinned design data."
          />
        ) : (
          <>
            <label className="mt-4 block max-w-md text-sm">
              <span className="font-medium text-slate-800">Frozen revision</span>
              <select
                value={revision?.id ?? ''}
                onChange={(e) => setSelectedRevisionId(e.target.value)}
                className={inputCls}
              >
                {frozenRevisions.map((r) => (
                  <option key={r.id} value={r.id}>{r.name} · {r.hash.slice(0, 12)}…</option>
                ))}
              </select>
            </label>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader><CardTitle>Builds &amp; units</CardTitle></CardHeader>
                <CardContent>
                  <div className="flex gap-2">
                    <input aria-label="Build name" value={buildName} onChange={(e) => setBuildName(e.target.value)} className={inputCls} />
                    <Button variant="primary" onClick={onCreateBuild} icon={<Hammer className="h-3.5 w-3.5" />}>Create build</Button>
                  </div>
                  {builds.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-600">No builds for this revision yet.</p>
                  ) : (
                    <ul className="mt-3 space-y-1">
                      {builds.map((b) => (
                        <li key={b.id} className="flex justify-between text-xs">
                          <span className="font-medium text-slate-800">{b.name ?? b.id}</span>
                          <span className="text-slate-500">{unitsForRevision.filter((u) => u.buildId === b.id).length} units</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-4 grid grid-cols-[1fr_1fr_auto] gap-2">
                    <select aria-label="Unit build" value={selectedBuildId} onChange={(e) => setUnitBuildId(e.target.value)} className={inputCls}>
                      {builds.map((b) => (<option key={b.id} value={b.id}>{b.name ?? b.id}</option>))}
                    </select>
                    <input aria-label="Unit serial" placeholder="Serial e.g. SN-001" value={unitSerial} onChange={(e) => setUnitSerial(e.target.value)} className={inputCls} />
                    <Button onClick={onAddUnit} disabled={!selectedBuildId || unitSerial.trim() === ''}>Add unit</Button>
                  </div>
                  {unitsForRevision.length > 0 ? (
                    <p className="mt-2 text-xs text-slate-600">Units: {unitsForRevision.map((u) => u.serial).join(', ')}</p>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>Record a test run</CardTitle></CardHeader>
                <CardContent>
                  <div className="flex gap-2">
                    <input aria-label="Procedure name" placeholder="New procedure name" value={procedureName} onChange={(e) => setProcedureName(e.target.value)} className={inputCls} />
                    <Button onClick={onAddProcedure} disabled={procedureName.trim() === ''}>Add procedure</Button>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <select aria-label="Unit" value={runUnit} onChange={(e) => setRunUnit(e.target.value)} className={inputCls}>
                      <option value="">Select unit…</option>
                      {unitsForRevision.map((u) => (<option key={`${u.buildId}:${u.serial}`} value={u.serial}>{u.serial}</option>))}
                    </select>
                    <select aria-label="Procedure" value={runProcedureId} onChange={(e) => setRunProcedureId(e.target.value)} className={inputCls}>
                      <option value="">Select procedure…</option>
                      {procedures.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                    </select>
                  </div>
                  <input aria-label="Firmware SHA-256" placeholder="Firmware SHA-256 (64 hex)" value={firmwareHash} onChange={(e) => setFirmwareHash(e.target.value)} className={inputCls} />
                  <div className="grid grid-cols-4 gap-2">
                    <input aria-label="Measurement name" value={mName} onChange={(e) => setMName(e.target.value)} className={inputCls} />
                    <input aria-label="Measurement value" placeholder="Value" inputMode="decimal" value={mValue} onChange={(e) => setMValue(e.target.value)} className={inputCls} />
                    <input aria-label="Measurement unit" value={mUnit} onChange={(e) => setMUnit(e.target.value)} className={inputCls} />
                    <span className="flex gap-1">
                      <input aria-label="Minimum" placeholder="Min" inputMode="decimal" value={mMin} onChange={(e) => setMMin(e.target.value)} className={inputCls} />
                      <input aria-label="Maximum" placeholder="Max" inputMode="decimal" value={mMax} onChange={(e) => setMMax(e.target.value)} className={inputCls} />
                    </span>
                  </div>
                  <label className="mt-1 block text-sm">
                    <span className="font-medium text-slate-800">Evidence file (required to pass)</span>
                    <input type="file" className="mt-1 block w-full text-xs" onChange={(e) => void onEvidence(e.target.files)} />
                  </label>
                  {evidenceRef ? <p className="mt-1 text-xs text-slate-600">Evidence: {evidenceRef.name} · {evidenceRef.sha256.slice(0, 12)}…</p> : null}
                  <Button variant="primary" className="mt-3" icon={<ClipboardCheck className="h-3.5 w-3.5" />} onClick={onRecordRun} disabled={runUnit === ''}>
                    Record run
                  </Button>
                  {runsForRevision.length > 0 ? (
                    <ul className="mt-4 space-y-1">
                      {runsForRevision.map((r, i) => (
                        <li key={r.id ?? i} className="flex items-center justify-between text-xs">
                          <span className="text-slate-800">{r.unitSerial} · {r.measurements.map((m) => `${m.name} ${m.value}${m.unit}`).join(', ')}</span>
                          <Badge variant={verdictBadge(r.verdict)}>{r.verdict}</Badge>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </CardContent>
              </Card>
            </div>

            <Card className="mt-4">
              <CardHeader><CardTitle>Factory pack gate</CardTitle></CardHeader>
              <CardContent>
                <label className="block text-sm">
                  <span className="font-medium text-slate-800">Gerber file names (one per line, for completeness check)</span>
                  <textarea value={gerberNames} onChange={(e) => setGerberNames(e.target.value)} rows={4} placeholder={'board-F_Cu.gtl\nboard-B_Cu.gbl\nboard-Edge_Cuts.gm1\nboard.drl'} className={`${inputCls} font-mono text-xs`} />
                </label>
                <Button variant="primary" className="mt-3" icon={<PackageCheck className="h-3.5 w-3.5" />} disabled={busy} onClick={() => void onEvaluatePack()}>
                  Evaluate pack
                </Button>
                {readiness ? (
                  <div className="mt-3">
                    <div className="flex flex-wrap gap-2">
                      <Badge variant={readiness.ok ? 'success' : 'error'}>Pack readiness {readiness.ok ? 'OK' : 'Blocked'}</Badge>
                      <Badge variant={readiness.factory.ok ? 'success' : 'error'}>Factory gate {readiness.factory.ok ? 'OK' : 'Blocked'}</Badge>
                      <Badge variant={readiness.gerber?.ok ? 'success' : 'error'}>
                        Gerber set {readiness.gerber ? (readiness.gerber.ok ? 'Complete' : 'Incomplete') : 'Not listed'}
                      </Badge>
                    </div>
                    {readiness.blockers.length > 0 ? (
                      <ul className="mt-2 space-y-1">{readiness.blockers.map((b) => (<li key={b} className="text-xs leading-5 text-rose-700">{b}</li>))}</ul>
                    ) : null}
                    {readiness.factory.manifest ? (
                      <div className="mt-2">
                        <p className="break-all font-mono text-[10px] leading-4 text-slate-600">Manifest hash: {readiness.factory.manifest.manifestHash}</p>
                        <Button className="mt-2" onClick={onDownloadManifest}>Download manifest JSON</Button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-600">Paste exported Gerber file names above; readiness refuses to pass without them.</p>
                )}
              </CardContent>
            </Card>

            <Card className="mt-4">
              <CardHeader><CardTitle>Changes (ECO-lite)</CardTitle></CardHeader>
              <CardContent>
                <input aria-label="Change title" placeholder="Change title — why is this change happening?" value={changeTitle} onChange={(e) => setChangeTitle(e.target.value)} className={inputCls} />
                <input aria-label="Change description" placeholder="Description / reason detail" value={changeDescription} onChange={(e) => setChangeDescription(e.target.value)} className={inputCls} />
                <Button className="mt-2" variant="primary" onClick={onStartChange} disabled={changeTitle.trim() === '' && changeDescription.trim() === ''}>
                  Start change from {revision?.name}
                </Button>
                {changes.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-600">No changes yet. A change always starts from a frozen parent with a stated reason.</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {changes.map((change) => {
                      const parent = (bundle?.revisions ?? []).find((r) => r.id === change.fromRevisionId);
                      const next = (bundle?.revisions ?? []).find((r) => r.id === change.toRevisionId);
                      const gate = parent && next ? validateChangeForFreeze(change, parent, next, bundle?.files) : null;
                      const summary = parent && next ? summarizeChange(parent, next, bundle?.files) : null;
                      return (
                        <li key={change.id} className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900">{change.title}</span>
                            <Badge variant={gate && gate.blockers.length === 0 ? 'success' : 'warning'}>
                              {gate && gate.blockers.length === 0 ? 'Freezable' : 'In change'}
                            </Badge>
                          </div>
                          {change.description ? <p className="mt-0.5 text-xs text-slate-600">{change.description}</p> : null}
                          {summary ? (
                            <p className="mt-1 text-xs text-slate-600">
                              Affected: {summary.affectedRefdes.join(', ') || 'none yet'} · retest {summary.requiresRetest ? 'required' : 'not required'}
                            </p>
                          ) : null}
                          {gate && gate.blockers.length > 0 ? (
                            <ul className="mt-1 space-y-0.5">{gate.blockers.map((b) => (<li key={b} className="text-xs leading-5 text-rose-700">{b}</li>))}</ul>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </section>
  );
};
