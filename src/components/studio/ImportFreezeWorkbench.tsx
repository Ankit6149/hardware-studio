'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { FileUp, Lock, PackageCheck } from 'lucide-react';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/Card';
import { EmptyState } from '../../ui/EmptyState';
import { bomToRecordLines, classifyFile, crossCheckBomCpl, parseBomCsv, parseCplCsv, parseKiCadNetlist, parseStepMetadata, parseStl } from '../../import/index';
import type { NetlistResult, StlResult } from '../../import/index';
import { parseKiCadBoard, parseDxf } from '../../import/index';
import { runErc } from '../../checks/erc';
import { parseSupplierBom, enrichBomWithSupplier } from '../../import/supplierBom';
import type { SupplierBomResult } from '../../import/supplierBom';
import type { KiCadBoardResult, DxfResult } from '../../import/index';
import type { StepMetadataResult } from '../../import/index';
import type { BomImportResult, CplImportResult, ImportIssue } from '../../import/index';
import { sha256Hex } from '../../record/index';
import { useProjectStore } from '../../store/projectStore';
import { useRecordStore } from '../../store/recordStore';
import { parseGerber } from '../../viewer2d/gerber';
import type { GerberParseResult } from '../../viewer2d/gerber';
import { GerberPreview } from '../../viewer2d/GerberPreview';
import { BoardViewer } from '../../viewer2d/BoardViewer';
import type { BomLine, DesignFileKind, DesignFileRef, Revision } from '../../record/index';

const GlbViewer = dynamic(
  () => import('../../viewer3d/GlbViewer').then((m) => m.GlbViewer),
  { ssr: false },
);
const StepViewer = dynamic(
  () => import('../../viewer3d/StepViewer').then((m) => m.StepViewer),
  { ssr: false },
);

function designKindFor(fileName: string): DesignFileKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.zip')) return 'gerber-zip';
  if (lower.endsWith('.bin') || lower.endsWith('.hex')) return 'firmware-bin';
  const kind = classifyFile(fileName);
  if (kind === 'drill') return 'drill';
  if (kind === 'step') return 'step';
  if (kind === 'glb') return 'glb';
  return 'other';
}

async function hashBytes(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes);
}

function IssueList({ title, issues }: { title: string; issues: ImportIssue[] }): React.JSX.Element | null {
  if (issues.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="text-xs font-semibold text-slate-800">{title} ({issues.length})</p>
      <ul className="mt-1 space-y-1">
        {issues.slice(0, 12).map((issue, i) => (
          <li key={`${issue.code}-${i}`} className="text-xs leading-5 text-rose-700">
            [{issue.code}] {issue.message}
          </li>
        ))}
        {issues.length > 12 ? (
          <li className="text-xs text-slate-500">…and {issues.length - 12} more</li>
        ) : null}
      </ul>
    </div>
  );
}

const SAMPLE_BOM = [
  'Reference,Value,Footprint,qty,MPN,Description',
  '"R1,R2",10k,Resistor_SMD:R_0402,2,RC0402FR-0710KL,Chip resistor',
  'U1,ESP32-C3-WROOM-02,RF_Module:ESP32-C3-WROOM-02,1,ESP32-C3-WROOM-02,WiFi module',
  'C1,100n,Capacitor_SMD:C_0402,1,CL05A104KA5NNNC,Decoupling',
].join('\n');

const SAMPLE_CPL = [
  'Designator,Val,Package,Mid X,Mid Y,Rotation,Layer',
  'R1,10k,R_0402,10.0,20.0,0,top',
  'R2,10k,R_0402,12.0,20.0,0,top',
  'U1,ESP32-C3-WROOM-02,ESP32-C3-WROOM-02,30.0,30.0,90,top',
  'C1,100n,C_0402,14.0,20.0,0,top',
].join('\n');

function fileListOf(file: File): FileList {
  const dt = new DataTransfer();
  dt.items.add(file);
  return dt.files;
}

export const ImportFreezeWorkbench: React.FC = () => {
  const projectId = useProjectStore((s) => s.id);
  const setActiveView = useProjectStore((s) => s.setActiveView);
  const projectName = useProjectStore((s) => s.projectName);
  const [bomResult, setBomResult] = useState<BomImportResult | null>(null);
  const [cplResult, setCplResult] = useState<CplImportResult | null>(null);
  const [supplierResult, setSupplierResult] = useState<SupplierBomResult | null>(null);
  const [files, setFiles] = useState<DesignFileRef[]>([]);
  const [glbUrl, setGlbUrl] = useState<string | null>(null);
  const [stepInfos, setStepInfos] = useState<{ name: string; result: StepMetadataResult }[]>([]);
  const [stepBytes, setStepBytes] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [gerberPreviews, setGerberPreviews] = useState<{ name: string; result: GerberParseResult }[]>([]);
  const [netlistInfos, setNetlistInfos] = useState<{ name: string; result: NetlistResult }[]>([]);
  const [stlInfos, setStlInfos] = useState<{ name: string; result: StlResult }[]>([]);
  const [boardInfos, setBoardInfos] = useState<{ name: string; result: KiCadBoardResult }[]>([]);
  const [dxfInfos, setDxfInfos] = useState<{ name: string; result: DxfResult }[]>([]);
  const [revName, setRevName] = useState('Rev A');
  const bundle = useRecordStore((s) => s.bundle);
  const loaded = useRecordStore((s) => s.loaded);
  const loadError = useRecordStore((s) => s.loadError);
  const initRecords = useRecordStore((s) => s.init);
  const storeAddFiles = useRecordStore((s) => s.addFiles);
  const addDraftRevision = useRecordStore((s) => s.addDraftRevision);
  const freezeStored = useRecordStore((s) => s.freeze);
  const frozen = useMemo(
    () => (bundle?.revisions ?? []).filter((r) => r.frozenAt !== undefined),
    [bundle],
  );

  useEffect(() => {
    if (!loaded) initRecords();
  }, [loaded, initRecords]);
  const [freezeError, setFreezeError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [glbUnits, setGlbUnits] = useState<'metres' | 'millimetres'>('metres');
  const [busy, setBusy] = useState(false);
  const glbUrlRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (glbUrlRef.current) URL.revokeObjectURL(glbUrlRef.current);
    },
    [],
  );

  const cross = useMemo(
    () => (bomResult && cplResult ? crossCheckBomCpl(bomResult, cplResult) : null),
    [bomResult, cplResult],
  );
  const enrichment = useMemo(
    () => (bomResult && supplierResult ? enrichBomWithSupplier(bomResult, supplierResult) : null),
    [bomResult, supplierResult],
  );
  const missingMpnCount = useMemo(
    () => bomResult?.bomLines.filter((l) => !l.mpn).length ?? 0,
    [bomResult],
  );
  const freezeBlockers: string[] = [];
  if (!bomResult) freezeBlockers.push('Import a BOM CSV first.');
  else if (!bomResult.ok) freezeBlockers.push('BOM import has errors/blockers — fix the file, freezing is refused.');
  if (missingMpnCount > 0) freezeBlockers.push(`${missingMpnCount} BOM line(s) have no MPN; a frozen revision requires one.`);
  if (cross && !cross.ok) freezeBlockers.push('BOM/CPL cross-check has blockers.');
  if (files.length === 0) freezeBlockers.push('Add at least one design file to pin by hash.');
  if (revName.trim() === '') freezeBlockers.push('Revision name is empty.');

  const addFiles = async (list: FileList | null, forcedKind?: DesignFileKind): Promise<void> => {
    if (!list) return;
    setBusy(true);
    setReadError(null);
    try {
      const next: DesignFileRef[] = [];
      for (const file of Array.from(list)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha256 = await hashBytes(bytes);
        next.push({
          id: `file-${sha256.slice(0, 16)}-${file.name}`,
          name: file.name,
          kind: forcedKind ?? designKindFor(file.name),
          sha256,
          sizeBytes: bytes.length,
        });
        if (/\.kicad_pcb$/i.test(file.name)) {
          const result = parseKiCadBoard(new TextDecoder().decode(bytes));
          setBoardInfos((prev) => [...prev.filter((b) => b.name !== file.name), { name: file.name, result }]);
        }
        if (/\.dxf$/i.test(file.name)) {
          const result = parseDxf(new TextDecoder().decode(bytes));
          setDxfInfos((prev) => [...prev.filter((d) => d.name !== file.name), { name: file.name, result }]);
        }
        if (/\.net$/i.test(file.name)) {
          const result = parseKiCadNetlist(new TextDecoder().decode(bytes));
          setNetlistInfos((prev) => [...prev.filter((n) => n.name !== file.name), { name: file.name, result }]);
        }
        if (/\.stl$/i.test(file.name)) {
          const result = parseStl(bytes);
          setStlInfos((prev) => [...prev.filter((s) => s.name !== file.name), { name: file.name, result }]);
        }
        if (classifyFile(file.name) === 'gerber') {
          const result = parseGerber(new TextDecoder().decode(bytes));
          setGerberPreviews((prev) => [...prev.filter((g) => g.name !== file.name), { name: file.name, result }]);
        }
        if (/\.(step|stp)$/i.test(file.name)) {
          const result = parseStepMetadata(new TextDecoder().decode(bytes));
          setStepInfos((prev) => [...prev.filter((s) => s.name !== file.name), { name: file.name, result }]);
          if (result.ok) setStepBytes({ name: file.name, bytes });
        }
        if (file.name.toLowerCase().endsWith('.glb')) {
          if (glbUrlRef.current) URL.revokeObjectURL(glbUrlRef.current);
          const url = URL.createObjectURL(file);
          glbUrlRef.current = url;
          setGlbUrl(url);
        }
      }
      setFiles((prev) => {
        const byId = new Map(prev.map((f) => [f.id, f]));
        for (const f of next) byId.set(f.id, f);
        return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
      });
      storeAddFiles(next);
    } catch (e: unknown) {
      setReadError(e instanceof Error ? `Could not read file: ${e.message}` : 'Could not read a selected file.');
    } finally {
      setBusy(false);
    }
  };

  const onBomFile = async (list: FileList | null): Promise<void> => {
    const file = list?.[0];
    if (!file) return;
    try {
      setBomResult(parseBomCsv(await file.text()));
    } catch (e: unknown) {
      setReadError(e instanceof Error ? `Could not read BOM file: ${e.message}` : 'Could not read BOM file.');
      return;
    }
    await addFiles(list, 'bom-csv');
  };

  const onCplFile = async (list: FileList | null): Promise<void> => {
    const file = list?.[0];
    if (!file) return;
    try {
      setCplResult(parseCplCsv(await file.text()));
    } catch (e: unknown) {
      setReadError(e instanceof Error ? `Could not read CPL file: ${e.message}` : 'Could not read CPL file.');
      return;
    }
    await addFiles(list, 'cpl-csv');
  };

  const onSupplierFile = async (list: FileList | null): Promise<void> => {
    const file = list?.[0];
    if (!file) return;
    try {
      setSupplierResult(parseSupplierBom(await file.text()));
    } catch (e: unknown) {
      setReadError(e instanceof Error ? `Could not read supplier BOM: ${e.message}` : 'Could not read supplier BOM.');
      return;
    }
    await addFiles(list, 'bom-csv');
  };

  const onFreeze = async (): Promise<void> => {
    if (!bomResult || freezeBlockers.length > 0) return;
    setBusy(true);
    setFreezeError(null);
    try {
      const mapped = bomToRecordLines(bomResult);
      if (mapped.blockers.length > 0) {
        setFreezeError(mapped.blockers.join(' '));
        return;
      }
      const bom: BomLine[] = mapped.lines;
      const draft: Revision = {
        id: `rev-${globalThis.crypto?.randomUUID?.() ?? String(Date.now())}`,
        productId: bundle?.product.id ?? projectId,
        name: revName.trim(),
        fileIds: files.map((f) => f.id),
        bom,
        hash: '',
      };
      addDraftRevision(draft);
      await freezeStored(draft.id, files);
    } catch (e: unknown) {
      setFreezeError(e instanceof Error ? e.message : 'Freeze failed for an unknown reason.');
    } finally {
      setBusy(false);
    }
  };

  const [dragging, setDragging] = useState(false);
  const [routedNote, setRoutedNote] = useState<string | null>(null);
  const dropInputRef = useRef<HTMLInputElement | null>(null);

  // One entry point: drop anything; each file is routed by name + CSV header.
  const routeFiles = async (list: FileList | null): Promise<void> => {
    if (!list || list.length === 0) return;
    const routed: string[] = [];
    for (const file of Array.from(list)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv')) {
        const header = (await file.text()).split(/\r?\n/, 1)[0].toLowerCase();
        if (/mid x|mid_x|posx|refx/.test(header) || /pos|cpl|pick/.test(lower)) {
          routed.push(`${file.name} → CPL`);
          await onCplFile(fileListOf(file));
        } else if (/lcsc|supplier|jlc/.test(header) || /supplier|jlc|lcsc/.test(lower)) {
          routed.push(`${file.name} → Supplier BOM`);
          await onSupplierFile(fileListOf(file));
        } else {
          routed.push(`${file.name} → BOM`);
          await onBomFile(fileListOf(file));
        }
      } else {
        routed.push(`${file.name} → design file`);
        await addFiles(fileListOf(file));
      }
    }
    setRoutedNote(routed.join(' · '));
  };

  const onLoadDemo = async (): Promise<void> => {
    setRoutedNote('Sample files loaded — labelled sample-, parsed by the same pipeline as your files.');
    await onBomFile(fileListOf(new File([SAMPLE_BOM], 'sample-bom.csv', { type: 'text/csv' })));
    await onCplFile(fileListOf(new File([SAMPLE_CPL], 'sample-pos.csv', { type: 'text/csv' })));
  };

  const nothingLoaded = !bomResult && !cplResult && files.length === 0;
  const stepState = (done: boolean): string => (done ? 'text-emerald-700' : 'text-slate-500');

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-4 py-4">
      <div className="mx-auto max-w-6xl">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-slate-950">Import &amp; Freeze</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
          Bring real design files for <span className="font-medium text-slate-800">{projectName}</span> in,
          verify them, and freeze an immutable revision pinned by SHA-256. Files are parsed and
          hashed locally; nothing is invented, and a failed check blocks the freeze. Frozen
          revisions persist in this browser and survive reload.
        </p>
        {loadError ? (
          <p role="alert" className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            Record store problem: {loadError}
          </p>
        ) : null}
        {readError ? (
          <p role="alert" className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{readError}</p>
        ) : null}

        <ol className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium" aria-label="Freeze steps">
          <li className={stepState(bomResult !== null)}>1. Drop files</li>
          <li aria-hidden className="text-slate-400">→</li>
          <li className={stepState(bomResult?.ok === true && freezeBlockers.length === 0)}>2. Checks pass</li>
          <li aria-hidden className="text-slate-400">→</li>
          <li className={stepState(frozen.length > 0)}>3. Freeze</li>
          <li aria-hidden className="text-slate-400">→</li>
          <li>
            <button
              type="button"
              disabled={frozen.length === 0}
              onClick={() => setActiveView('build-test-pack')}
              className="font-medium text-slate-900 underline decoration-slate-400 underline-offset-4 disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline"
            >
              4. Build, test &amp; pack
            </button>
          </li>
        </ol>

        <div
          role="button"
          tabIndex={0}
          aria-label="Drop design files here, or activate to choose files"
          onClick={() => dropInputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dropInputRef.current?.click(); } }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void routeFiles(e.dataTransfer.files); }}
          className={`mt-4 cursor-pointer border border-dashed px-4 py-8 text-center transition-colors focus:outline-none focus:ring-2 focus:ring-slate-500 ${dragging ? 'border-slate-900 bg-slate-100' : 'border-slate-300 bg-white hover:border-slate-500'}`}
        >
          <FileUp className="mx-auto h-7 w-7 text-slate-500" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-slate-900">Drop your files here — BOM, CPL, Gerber, STEP, netlist, anything</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">Each file is detected, parsed, and checked automatically. Or click to choose files.</p>
          <input
            ref={dropInputRef}
            type="file"
            multiple
            className="hidden"
            disabled={busy}
            onChange={(e) => { void routeFiles(e.target.files); e.target.value = ''; }}
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={() => void onLoadDemo()}>Try with sample files</Button>
          {routedNote ? <p aria-live="polite" className="text-xs leading-5 text-slate-700">{routedNote}</p> : null}
        </div>

        <div className="mt-8 grid gap-10 lg:grid-cols-2">
          <section aria-label="Import results">
            <h2 className="border-b border-slate-900 pb-2 text-sm font-semibold tracking-[-0.01em] text-slate-950">Checks</h2>
            <div className="pt-3">
              <details className="text-sm">
                <summary className="cursor-pointer text-xs font-medium text-slate-600">Import one file type at a time instead</summary>
              <div className="mt-2 space-y-3 text-sm">
                <label className="block">
                  <span className="font-medium text-slate-800">BOM CSV (KiCad export)</span>
                  <input type="file" accept=".csv,text/csv" disabled={busy} className="mt-1 block w-full text-xs disabled:opacity-60" onChange={(e) => void onBomFile(e.target.files)} />
                </label>
                <label className="block">
                  <span className="font-medium text-slate-800">CPL / position CSV</span>
                  <input type="file" accept=".csv,text/csv" disabled={busy} className="mt-1 block w-full text-xs disabled:opacity-60" onChange={(e) => void onCplFile(e.target.files)} />
                </label>
                <label className="block">
                  <span className="font-medium text-slate-800">Supplier BOM CSV (JLCPCB/LCSC, optional)</span>
                  <input type="file" accept=".csv,text/csv" disabled={busy} className="mt-1 block w-full text-xs disabled:opacity-60" onChange={(e) => void onSupplierFile(e.target.files)} />
                </label>
                <label className="block">
                  <span className="font-medium text-slate-800">Design files (Gerber zip, STEP, GLB, firmware…)</span>
                  <input type="file" multiple disabled={busy} className="mt-1 block w-full text-xs disabled:opacity-60" onChange={(e) => void addFiles(e.target.files)} />
                </label>
              </div>
              </details>
              {nothingLoaded ? (
                <EmptyState
                  icon={<FileUp className="h-8 w-8 text-slate-400" />}
                  title="No files yet"
                  description="Start with your BOM CSV. Everything else — checks, 3D, freeze — unlocks from real files."
                />
              ) : null}
              {bomResult ? (
                <div className="mt-2 flex items-center gap-2">
                  <Badge variant={bomResult.ok ? 'success' : 'error'}>BOM {bomResult.ok ? 'OK' : 'Blocked'}</Badge>
                  <span className="text-xs text-slate-600">{bomResult.bomLines.length} lines · {bomResult.items.length} placements</span>
                </div>
              ) : null}
              <IssueList title="BOM errors" issues={bomResult?.errors ?? []} />
              <IssueList title="BOM blockers" issues={bomResult?.blockers ?? []} />
              {cplResult ? (
                <div className="mt-3 flex items-center gap-2">
                  <Badge variant={cplResult.ok ? 'success' : 'error'}>CPL {cplResult.ok ? 'OK' : 'Blocked'}</Badge>
                  <span className="text-xs text-slate-600">{cplResult.cplLines.length} placements (converted to mm)</span>
                </div>
              ) : null}
              <IssueList title="CPL errors" issues={cplResult?.errors ?? []} />
              <IssueList title="CPL blockers" issues={cplResult?.blockers ?? []} />
              {cross ? (
                <div className="mt-3">
                  <div className="flex items-center gap-2">
                    <Badge variant={cross.ok ? 'success' : 'error'}>Cross-check {cross.ok ? 'OK' : 'Blocked'}</Badge>
                    <span className="text-xs text-slate-600">{cross.matchedRefdes.length} matched</span>
                  </div>
                  <IssueList title="Cross-check blockers" issues={cross.blockers} />
                </div>
              ) : null}
              {supplierResult ? (
                <div className="mt-3">
                  <div className="flex items-center gap-2">
                    <Badge variant={supplierResult.ok ? 'success' : 'error'}>Supplier {supplierResult.ok ? 'OK' : 'Blocked'}</Badge>
                    <span className="text-xs text-slate-600">{supplierResult.lines.length} lines</span>
                  </div>
                  <IssueList title="Supplier errors" issues={supplierResult.errors} />
                  <IssueList title="Supplier blockers" issues={supplierResult.blockers} />
                  {enrichment ? (
                    <p className="mt-2 text-xs leading-5 text-slate-700">
                      LCSC matched: {Object.keys(enrichment.matches).length} refs
                      {enrichment.blockers.length > 0 ? (
                        <span className="text-rose-700"> · Blockers: {enrichment.blockers.slice(0, 8).join(', ')}{enrichment.blockers.length > 8 ? '…' : ''}</span>
                      ) : ' · full coverage'}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>
          <section aria-label="Pinned files and freeze">
            <h2 className="border-b border-slate-900 pb-2 text-sm font-semibold tracking-[-0.01em] text-slate-950">Pinned files &amp; freeze</h2>
            <div className="pt-3">
              {files.length === 0 ? (
                <p className="text-sm text-slate-600">No design files pinned yet.</p>
              ) : (
                <ul className="space-y-1">
                  {files.map((f) => (
                    <li key={f.id} className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="min-w-0 truncate font-medium text-slate-800">{f.name}</span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-500" title={f.sha256}>
                        {f.kind} · {f.sha256.slice(0, 12)}… · {f.sizeBytes} B
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <label className="mt-4 block text-sm">
                <span className="font-medium text-slate-800">Revision name</span>
                <input
                  value={revName}
                  onChange={(e) => setRevName(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-500"
                />
              </label>
              {freezeBlockers.length > 0 ? (
                <ul className="mt-3 space-y-1">
                  {freezeBlockers.map((b) => (
                    <li key={b} className="text-xs leading-5 text-rose-700">Blocked: {b}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700">
                  <PackageCheck className="h-3.5 w-3.5" /> Ready to freeze.
                </p>
              )}
              {freezeError ? <p role="alert" className="mt-2 text-xs leading-5 text-rose-700">{freezeError}</p> : null}
              <Button
                variant="primary"
                className="mt-3"
                icon={<Lock className="h-3.5 w-3.5" />}
                disabled={busy || freezeBlockers.length > 0}
                onClick={() => void onFreeze()}
              >
                Freeze revision
              </Button>
              {frozen.length > 0 ? (
                <ul className="mt-4 space-y-2">
                  {frozen.map((rev) => (
                    <li key={rev.id} className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">{rev.name}</span>
                        <Badge variant="success">Frozen</Badge>
                      </div>
                      <p className="mt-0.5 break-all font-mono text-[10px] leading-4 text-slate-600">{rev.hash}</p>
                      <p className="text-[11px] text-slate-500">
                        {rev.frozenAt} · {rev.bom.length} BOM lines · {rev.fileIds.length} files
                      </p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>
        </div>

        {netlistInfos.length > 0 || stlInfos.length > 0 || boardInfos.length > 0 || dxfInfos.length > 0 ? (
          <Card className="mt-4">
            <CardHeader><CardTitle>Boards, netlists, drawings &amp; meshes (parsed)</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {boardInfos.map(({ name, result }) => (
                  <li key={name} className="text-xs leading-5">
                    <span className="font-semibold text-slate-800">{name}</span>{' '}
                    <Badge variant={result.ok ? 'success' : 'error'}>{result.ok ? 'Board OK' : 'Board blocked'}</Badge>
                    <span className="text-slate-600">
                      {' '}{result.footprints.length} footprints
                      {result.outlineMm ? ` · outline ${result.outlineMm.width.toFixed(1)} × ${result.outlineMm.height.toFixed(1)} mm` : ' · no Edge.Cuts outline'}
                    </span>
                    {!result.ok ? <span className="text-rose-700"> {[...result.errors, ...result.blockers].map((e) => e.message).join(' ')}</span> : null}
                    {result.outlineMm ? <BoardViewer result={result} title={name} /> : null}
                  </li>
                ))}
                {dxfInfos.map(({ name, result }) => (
                  <li key={name} className="text-xs leading-5">
                    <span className="font-semibold text-slate-800">{name}</span>{' '}
                    <Badge variant={result.ok ? 'success' : 'error'}>{result.ok ? 'DXF OK' : 'DXF rejected'}</Badge>
                    <span className="text-slate-600">
                      {' '}{result.entities.length} entities
                      {result.bounds?.sizeMm ? ` · ${result.bounds.sizeMm.map((n) => n.toFixed(1)).join(' × ')} mm` : ' · units unproven'}
                    </span>
                    {!result.ok ? <span className="text-rose-700"> {result.errors.map((e) => e.message).join(' ')}</span> : null}
                  </li>
                ))}
                {netlistInfos.map(({ name, result }) => {
                  const erc = runErc(result);
                  return (
                    <li key={name} className="text-xs leading-5">
                      <span className="font-semibold text-slate-800">{name}</span>{' '}
                      <Badge variant={result.ok ? 'success' : 'error'}>{result.ok ? 'Netlist OK' : 'Netlist blocked'}</Badge>{' '}
                      <Badge variant={erc.ok ? 'success' : 'error'}>ERC {erc.ok ? 'pass' : `${erc.blockers.length} blockers`}</Badge>
                      <span className="text-slate-600"> {result.components.length} components · {result.nets.length} nets{erc.warnings.length > 0 ? ` · ${erc.warnings.length} ERC warnings` : ''}</span>
                      {!erc.ok ? <span className="text-rose-700"> {erc.blockers.map((b) => b.message).join(' ')}</span> : null}
                      {!result.ok ? <span className="text-rose-700"> {[...result.errors, ...result.blockers].map((e) => e.message).join(' ')}</span> : null}
                    </li>
                  );
                })}
                {stlInfos.map(({ name, result }) => (
                  <li key={name} className="text-xs leading-5">
                    <span className="font-semibold text-slate-800">{name}</span>{' '}
                    <Badge variant={result.ok ? 'success' : 'error'}>{result.ok ? 'STL OK' : 'STL rejected'}</Badge>
                    <span className="text-slate-600">
                      {' '}{result.format ?? ''} · {result.triangleCount} triangles
                      {result.bounds ? ` · ${result.bounds.size.map((n) => n.toFixed(1)).join(' × ')} file-units (STL has no unit)` : ''}
                    </span>
                    {!result.ok ? <span className="text-rose-700"> {result.errors.map((e) => e.message).join(' ')}</span> : null}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        {gerberPreviews.length > 0 ? (
          <Card className="mt-4">
            <CardHeader><CardTitle>Gerber layers (parsed geometry)</CardTitle></CardHeader>
            <CardContent>
              {gerberPreviews.map(({ name, result }) =>
                result.ok ? (
                  <GerberPreview key={name} result={result} title={name} />
                ) : (
                  <p key={name} className="text-xs leading-5 text-rose-700">
                    {name}: {result.errors.map((e) => `[${e.code}] ${e.message}`).join(' ')}
                  </p>
                ),
              )}
            </CardContent>
          </Card>
        ) : null}

        {stepInfos.length > 0 ? (
          <Card className="mt-4">
            <CardHeader><CardTitle>STEP files (proven metadata)</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-3">
                {stepInfos.map(({ name, result }) => (
                  <li key={name} className="text-xs leading-5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-800">{name}</span>
                      <Badge variant={result.ok ? 'success' : 'error'}>{result.ok ? 'STEP OK' : 'STEP rejected'}</Badge>
                    </div>
                    {result.ok ? (
                      <p className="mt-0.5 text-slate-600">
                        Schema {result.schema ?? 'unknown'} · Products {result.productNames.join(', ') || 'none named'} ·
                        Unit {result.lengthUnit.unit}
                        {result.pointBounds.sizeMm
                          ? ` · Control-point size ${result.pointBounds.sizeMm.map((n) => n.toFixed(1)).join(' × ')} mm (approx, not exact B-Rep bbox)`
                          : ' · Size unknown (unit or points unproven)'}
                        {' '}· Solids {result.entityCounts.manifoldSolidBrep}, shells {result.entityCounts.closedShell}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-rose-700">{result.errors.map((e) => e.message).join(' ')}</p>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-5 text-slate-600">
                Tessellated below with OpenCascade (WASM) at millimetre output when a valid STEP
                is loaded. The STEP file itself stays the pinned CAD record.
              </p>
              {stepBytes ? (
                <div className="mt-3 h-96">
                  <StepViewer key={stepBytes.name} bytes={stepBytes.bytes} name={stepBytes.name} />
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {glbUrl ? (
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>3D model (true file geometry)</CardTitle>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                Model units
                <select
                  value={glbUnits}
                  onChange={(e) => setGlbUnits(e.target.value as 'metres' | 'millimetres')}
                  className="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-slate-500"
                >
                  <option value="metres">Metres (glTF standard)</option>
                  <option value="millimetres">Millimetres (CAD export)</option>
                </select>
              </label>
            </CardHeader>
            <div className="h-96">
              <GlbViewer key={glbUnits} src={glbUrl} unitsPerMm={glbUnits === 'metres' ? 0.001 : 1} />
            </div>
            <CardContent>
              <p className="text-xs leading-5 text-slate-600">
                Measurements use the units you selected above — glTF files are metres by the
                standard; many CAD exports write millimetres. Pick what your exporter wrote;
                the viewer never guesses the scale silently.
              </p>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </section>
  );
};
