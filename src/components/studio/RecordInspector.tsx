'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { describeRevision, summarizeBundle } from '../../record/inspect';
import { useRecordStore } from '../../store/recordStore';

const ROW: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-baseline justify-between gap-3 py-0.5">
    <dt className="text-slate-500">{label}</dt>
    <dd className="text-right font-medium tabular-nums text-slate-900">{value}</dd>
  </div>
);

/**
 * Permanent read-only inspector: derived facts about the durable record
 * bundle (summarizeBundle / describeRevision). Shows nothing when no
 * bundle exists yet — never placeholder counts.
 */
export const RecordInspector: React.FC = () => {
  const bundle = useRecordStore((s) => s.bundle);
  const loaded = useRecordStore((s) => s.loaded);
  const loadError = useRecordStore((s) => s.loadError);
  const init = useRecordStore((s) => s.init);
  const [revisionId, setRevisionId] = useState('');

  useEffect(() => {
    if (!loaded) init();
  }, [loaded, init]);

  const summary = useMemo(() => summarizeBundle(bundle), [bundle]);
  const detail = useMemo(
    () => (revisionId === '' ? null : describeRevision(bundle, revisionId)),
    [bundle, revisionId],
  );

  return (
    <aside
      aria-label="Record inspector"
      className="flex w-64 shrink-0 flex-col overflow-y-auto border-l border-slate-200 bg-white px-3 py-3 text-xs leading-5"
    >
      <div className="flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-slate-500" aria-hidden="true" />
        <h2 className="text-sm font-semibold tracking-tight text-slate-950">Record</h2>
      </div>

      {loadError ? (
        <p role="alert" className="mt-2 text-rose-700">{loadError}</p>
      ) : null}

      {!summary.loaded ? (
        <p className="mt-2 text-slate-600">
          No record loaded yet. Import files in Import &amp; Freeze to start one.
        </p>
      ) : (
        <>
          <p className="mt-1 font-medium text-slate-800">{summary.productName}</p>
          <dl className="mt-2">
            <ROW label="Files" value={String(summary.counts.files)} />
            <ROW label="Revisions" value={`${summary.counts.revisions} (${summary.counts.frozenRevisions} frozen)`} />
            <ROW label="Builds" value={String(summary.counts.builds)} />
            <ROW label="Units" value={`${summary.counts.units} (${summary.unitsByFirmware.stamped} firmware-stamped)`} />
            <ROW label="Procedures" value={String(summary.counts.procedures)} />
            <ROW
              label="Test runs"
              value={`${summary.counts.testRuns} (${summary.verdictCounts.pass} pass · ${summary.verdictCounts.fail} fail · ${summary.verdictCounts.blocked} blocked)`}
            />
            <ROW label="Changes" value={`${summary.counts.changes} (${summary.openChanges.length} open)`} />
          </dl>

          {summary.latestFrozen ? (
            <div className="mt-3 border-t border-slate-100 pt-2">
              <p className="font-medium text-slate-800">Latest frozen revision</p>
              <dl className="mt-1">
                <ROW label="Name" value={summary.latestFrozen.name} />
                <ROW label="Frozen" value={summary.latestFrozen.frozenAt.slice(0, 10)} />
                <ROW label="Hash" value={`${summary.latestFrozen.hash.slice(0, 12)}…`} />
                <ROW label="BOM lines" value={String(summary.latestFrozen.bomLines)} />
                <ROW label="Files" value={String(summary.latestFrozen.fileCount)} />
              </dl>
            </div>
          ) : null}

          {bundle !== null && bundle.revisions.length > 0 ? (
            <div className="mt-3 border-t border-slate-100 pt-2">
              <label htmlFor="record-inspector-revision" className="font-medium text-slate-800">
                Inspect revision
              </label>
              <select
                id="record-inspector-revision"
                value={revisionId}
                onChange={(e) => setRevisionId(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-500"
              >
                <option value="">Select…</option>
                {bundle.revisions.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
              {detail ? (
                <dl className="mt-2">
                  <ROW label="Hash" value={`${detail.revision.hash.slice(0, 12)}…`} />
                  <ROW label="Files" value={String(detail.files.length)} />
                  <ROW label="Missing file ids" value={String(detail.missingFileIds.length)} />
                  <ROW label="Builds" value={String(detail.builds.length)} />
                  <ROW label="Test runs" value={String(detail.runs.length)} />
                </dl>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </aside>
  );
};
