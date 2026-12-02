'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Blocks, Download, Pin } from 'lucide-react';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/Card';
import { BLOCKS, compose, generateFirmwareProject } from '../../builder/index';
import { generatePanelDxf } from '../../builder/enclosureDxf';
import { parseKiCadNetlist, parseDxf } from '../../import/index';
import { runErc } from '../../checks/erc';
import { sha256Hex } from '../../record/index';
import { useRecordStore } from '../../store/recordStore';
import { useDesignStore } from '../../store/designStore';
import { WiringCanvas } from './WiringCanvas';

const inputCls =
  'mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-500 disabled:opacity-60';

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export const BuilderWorkbench: React.FC = () => {
  const addFiles = useRecordStore((s) => s.addFiles);
  const loaded = useRecordStore((s) => s.loaded);
  const init = useRecordStore((s) => s.init);
  useEffect(() => {
    if (!loaded) init();
  }, [loaded, init]);

  const design = useDesignStore((s) => s.design);
  const dispatch = useDesignStore((s) => s.dispatch);
  const undoDesign = useDesignStore((s) => s.undo);
  const lastResult = useDesignStore((s) => s.lastResult);
  const selected = design.blockIds;
  const [draftWires, setDraftWires] = useState<{ from: string; to: string }[]>([]);
  const wires = design.wires;
  const [panelW, setPanelW] = useState('70');
  const [panelH, setPanelH] = useState('50');
  const [cornerR, setCornerR] = useState('3');
  const [withUsb, setWithUsb] = useState(true);
  const [withScrews, setWithScrews] = useState(true);
  const [dxfText, setDxfText] = useState<string | null>(null);
  const [dxfError, setDxfError] = useState<string | null>(null);
  const [pinMessage, setPinMessage] = useState<string | null>(null);

  const composed = useMemo(() => compose(selected, wires), [selected, wires]);
  const firmware = useMemo(() => generateFirmwareProject(composed), [composed]);
  const erc = useMemo(() => {
    if (composed.netlistText === '') return null;
    return runErc(parseKiCadNetlist(composed.netlistText));
  }, [composed]);

  const toggle = (id: string): void => {
    dispatch(selected.includes(id)
      ? { type: 'design.removeBlock', blockId: id }
      : { type: 'design.addBlock', blockId: id });
  };
  const connectDraft = (index: number): void => {
    const draft = draftWires[index];
    const result = dispatch({ type: 'design.connect', from: draft.from.trim(), to: draft.to.trim() });
    if (result.ok) setDraftWires((prev) => prev.filter((_, j) => j !== index));
  };

  const bomCsv = (): string => {
    const esc = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    return [
      'Reference,Value,Footprint,MPN,Quantity',
      ...composed.bom.map((l) =>
        [esc(l.rawReference), esc(l.value), esc(l.footprint), esc(l.mpn ?? ''), String(l.quantity)].join(','),
      ),
    ].join('\n');
  };

  const onGenerateDxf = (): void => {
    setDxfError(null);
    dispatch({
      type: 'design.setPanel',
      panel: {
        widthMm: Number(panelW), heightMm: Number(panelH),
        cornerRadiusMm: Number(cornerR) || 0, usbCutout: withUsb, screwHoles: withScrews,
      },
    });
    try {
      const w = Number(panelW);
      const h = Number(panelH);
      const text = generatePanelDxf({
        widthMm: w,
        heightMm: h,
        cornerRadiusMm: Number(cornerR) || 0,
        usbCutouts: withUsb ? [{ xMm: w / 2 - 4.5, yMm: 0, widthMm: 9, heightMm: 3.5 }] : [],
        screwHoles: withScrews
          ? [
              { xMm: 4, yMm: 4, diameterMm: 3 }, { xMm: w - 4, yMm: 4, diameterMm: 3 },
              { xMm: 4, yMm: h - 4, diameterMm: 3 }, { xMm: w - 4, yMm: h - 4, diameterMm: 3 },
            ]
          : [],
      });
      setDxfText(text);
    } catch (e: unknown) {
      setDxfText(null);
      setDxfError(e instanceof Error ? e.message : 'Panel generation failed.');
    }
  };

  const dxfParsed = useMemo(() => (dxfText === null ? null : parseDxf(dxfText)), [dxfText]);

  const onPin = async (): Promise<void> => {
    const files = [];
    if (composed.netlistText !== '') {
      const bytes = new TextEncoder().encode(composed.netlistText);
      files.push({
        id: `file-${(await sha256Hex(bytes)).slice(0, 16)}-builder.net`,
        name: 'builder.net', kind: 'other' as const,
        sha256: await sha256Hex(bytes), sizeBytes: bytes.length,
      });
    }
    if (dxfText !== null) {
      const bytes = new TextEncoder().encode(dxfText);
      const sha = await sha256Hex(bytes);
      files.push({
        id: `file-${sha.slice(0, 16)}-panel.dxf`,
        name: 'panel.dxf', kind: 'other' as const, sha256: sha, sizeBytes: bytes.length,
      });
    }
    if (files.length === 0) {
      setPinMessage('Nothing to pin yet — compose blocks or generate the panel first.');
      return;
    }
    addFiles(files);
    setPinMessage(`Pinned ${files.length} generated file(s) to the record by hash. They can now join a frozen revision in Import & Freeze.`);
  };

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-4 py-4">
      <div className="mx-auto max-w-6xl">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-slate-950">Builder Mode</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
          Build a simple product from tested reference blocks. The composer generates a real
          KiCad netlist and BOM, then re-parses and ERC-checks its own output live. Signals
          stay block-local until you wire them — power rails merge by name and are validated.
          Generic passives carry no invented MPN, stock, or price.
        </p>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>1 · Pick blocks</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {BLOCKS.map((block) => (
                  <li key={block.id}>
                    <label className="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selected.includes(block.id)}
                        onChange={() => toggle(block.id)}
                        className="mt-1 h-4 w-4 accent-slate-900"
                      />
                      <span>
                        <span className="font-medium text-slate-900">{block.name}</span>
                        <span className="block text-xs text-slate-600">
                          {block.parts.map((p) => `${p.refPrefix} ${p.value}`).join(', ')} · rails {block.rails.join(', ')}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <p className="text-sm font-medium text-slate-800">Wire it visually</p>
                <div className="mt-2">
                  <WiringCanvas
                    endpoints={composed.endpoints}
                    wires={wires}
                    onConnect={(from, to) => dispatch({ type: 'design.connect', from, to })}
                    onDisconnect={(from, to) => dispatch({ type: 'design.disconnect', from, to })}
                  />
                </div>
                <p className="mt-4 text-sm font-medium text-slate-800">Or type endpoints</p>
                <datalist id="builder-endpoints">
                  {composed.endpoints.map((ep) => (<option key={ep} value={ep} />))}
                </datalist>
                {wires.map((wire) => (
                  <div key={`${wire.from}-${wire.to}`} className="mt-1 flex items-center justify-between gap-2 text-sm">
                    <span className="font-mono text-xs text-slate-800">{wire.from} → {wire.to}</span>
                    <Button onClick={() => dispatch({ type: 'design.disconnect', from: wire.from, to: wire.to })}>Remove</Button>
                  </div>
                ))}
                {draftWires.map((wire, i) => (
                  <div key={i} className="mt-1 grid grid-cols-[1fr_1fr_auto_auto] gap-2">
                    <input aria-label={`New wire ${i + 1} from`} list="builder-endpoints" placeholder="U1.9" value={wire.from}
                      onChange={(e) => setDraftWires((prev) => prev.map((w, j) => (j === i ? { ...w, from: e.target.value } : w)))} className={inputCls} />
                    <input aria-label={`New wire ${i + 1} to`} list="builder-endpoints" placeholder="R2.1" value={wire.to}
                      onChange={(e) => setDraftWires((prev) => prev.map((w, j) => (j === i ? { ...w, to: e.target.value } : w)))} className={inputCls} />
                    <Button disabled={wire.from.trim() === '' || wire.to.trim() === ''} onClick={() => connectDraft(i)}>Connect</Button>
                    <Button onClick={() => setDraftWires((prev) => prev.filter((_, j) => j !== i))}>Discard</Button>
                  </div>
                ))}
                <div className="mt-2 flex gap-2">
                  <Button onClick={() => setDraftWires((prev) => [...prev, { from: '', to: '' }])}>Add wire</Button>
                  <Button onClick={() => undoDesign()}>Undo</Button>
                </div>
                {lastResult && !lastResult.ok ? (
                  <p role="alert" className="mt-1 text-xs leading-5 text-rose-700">
                    {lastResult.blockers.map((b) => b.message).join(' ')}
                  </p>
                ) : null}
                <p className="mt-1 text-xs text-slate-600">Endpoints are composed refs (see parts list). Wiring two rails together is blocked as a short.</p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Badge variant={composed.ok ? 'success' : 'error'}>Compose {composed.ok ? 'OK' : 'Blocked'}</Badge>
                {erc ? <Badge variant={erc.ok ? 'success' : 'error'}>ERC {erc.ok ? 'pass' : `${erc.blockers.length} blockers`}</Badge> : null}
                <span className="text-xs text-slate-600">{composed.components.length} parts</span>
                <Badge variant={firmware.ok ? 'warning' : 'error'}>
                  Firmware {firmware.ok ? 'skeleton — review before flashing' : 'blocked'}
                </Badge>
              </div>
              {[...composed.errors, ...composed.blockers].length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {[...composed.errors, ...composed.blockers].map((e, i) => (
                    <li key={e.code + i} className="text-xs leading-5 text-rose-700">[{e.code}] {e.message}</li>
                  ))}
                </ul>
              ) : null}
              {erc && !erc.ok ? (
                <ul className="mt-2 space-y-1">
                  {erc.blockers.map((b, i) => (<li key={b.code + i} className="text-xs leading-5 text-rose-700">ERC [{b.code}] {b.message}</li>))}
                </ul>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={composed.netlistText === ''} icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('builder.net', composed.netlistText, 'text/plain')}>
                  KiCad netlist (.net)
                </Button>
                <Button disabled={composed.bom.length === 0} icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('builder-bom.csv', bomCsv(), 'text/csv')}>
                  BOM CSV
                </Button>
                <Button disabled={!firmware.ok} icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('platformio.ini', firmware.files['platformio.ini'] ?? '', 'text/plain')}>
                  platformio.ini
                </Button>
                <Button disabled={!firmware.ok} icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('main.cpp', firmware.files['src/main.cpp'] ?? '', 'text/plain')}>
                  src/main.cpp
                </Button>
                <Button disabled={!firmware.ok} icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('firmware-README.md', firmware.files['README.md'] ?? '', 'text/markdown')}>
                  Firmware README
                </Button>
                <Button variant="primary" icon={<Pin className="h-3.5 w-3.5" />} onClick={() => void onPin()}>Pin generated files</Button>
              </div>
              {pinMessage ? <p aria-live="polite" className="mt-2 text-xs leading-5 text-slate-700">{pinMessage}</p> : null}
              {composed.bom.length > 0 ? (
                <ul className="mt-3 space-y-1">
                  {composed.bom.map((l) => (
                    <li key={l.rawReference + l.value} className="flex justify-between gap-3 text-xs">
                      <span className="text-slate-800">{l.rawReference} · {l.value}</span>
                      <span className="text-slate-500">{l.mpn ?? 'generic (no MPN)'} ×{l.quantity}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>2 · Enclosure panel (DXF)</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-sm"><span className="font-medium text-slate-800">Width mm</span>
                  <input value={panelW} onChange={(e) => setPanelW(e.target.value)} inputMode="decimal" className={inputCls} /></label>
                <label className="text-sm"><span className="font-medium text-slate-800">Height mm</span>
                  <input value={panelH} onChange={(e) => setPanelH(e.target.value)} inputMode="decimal" className={inputCls} /></label>
                <label className="text-sm"><span className="font-medium text-slate-800">Corner R mm</span>
                  <input value={cornerR} onChange={(e) => setCornerR(e.target.value)} inputMode="decimal" className={inputCls} /></label>
              </div>
              <div className="mt-3 space-y-1">
                <label className="flex items-center gap-2 text-sm text-slate-800">
                  <input type="checkbox" checked={withUsb} onChange={(e) => setWithUsb(e.target.checked)} className="h-4 w-4 accent-slate-900" />
                  USB-C cutout, bottom centre (9 × 3.5 mm)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-800">
                  <input type="checkbox" checked={withScrews} onChange={(e) => setWithScrews(e.target.checked)} className="h-4 w-4 accent-slate-900" />
                  4× M3 screw holes, 4 mm inset
                </label>
              </div>
              <Button variant="primary" className="mt-3" icon={<Blocks className="h-3.5 w-3.5" />} onClick={onGenerateDxf}>Generate &amp; verify DXF</Button>
              {dxfError ? <p role="alert" className="mt-2 text-xs leading-5 text-rose-700">{dxfError}</p> : null}
              {dxfText !== null && dxfParsed ? (
                <div className="mt-3">
                  <Badge variant={dxfParsed.ok ? 'success' : 'error'}>Parse-back {dxfParsed.ok ? 'verified' : 'failed'}</Badge>
                  <span className="ml-2 text-xs text-slate-600">
                    {dxfParsed.entities.length} entities
                    {dxfParsed.bounds?.sizeMm ? ` · ${dxfParsed.bounds.sizeMm.map((n) => n.toFixed(1)).join(' × ')} mm` : ''}
                  </span>
                  <div><Button className="mt-2" icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('panel.dxf', dxfText, 'application/dxf')}>Download panel.dxf</Button></div>
                </div>
              ) : null}
              <p className="mt-3 text-xs leading-5 text-slate-600">
                The DXF is re-parsed with the production parser above — bounds must match your
                inputs exactly or it does not ship. Pin it with the netlist, then freeze both in
                Import &amp; Freeze.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
};
