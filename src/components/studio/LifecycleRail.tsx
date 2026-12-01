'use client';

import React, { useEffect } from 'react';
import { CheckCircle2, Circle, type LucideIcon } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { HS_EASE } from '../../ui/motion';
import { useProjectStore } from '../../store/projectStore';
import { useRecordStore } from '../../store/recordStore';

interface Stage {
  id: string;
  label: string;
  viewId: string;
  done: boolean;
  hint: string;
}

/**
 * Lifecycle rail: the product's real structure (Define -> Freeze -> Build ->
 * Test -> Flash -> Release) with status derived from the durable record
 * bundle. Status is evidence from records, never a score.
 */
export const LifecycleRail: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const activeView = useProjectStore((s) => s.activeView);
  const setActiveView = useProjectStore((s) => s.setActiveView);
  const bundle = useRecordStore((s) => s.bundle);
  const loaded = useRecordStore((s) => s.loaded);
  const init = useRecordStore((s) => s.init);

  useEffect(() => {
    if (!loaded) init();
  }, [loaded, init]);

  const frozenCount = (bundle?.revisions ?? []).filter((r) => r.frozenAt !== undefined).length;
  const passCount = (bundle?.testRuns ?? []).filter((r) => r.verdict === 'pass').length;
  const flashedCount = (bundle?.units ?? []).filter((u) => u.firmwareHash !== undefined).length;

  const stages: Stage[] = [
    {
      id: 'define', label: 'Define', viewId: 'import-freeze',
      done: (bundle?.files.length ?? 0) > 0,
      hint: `${bundle?.files.length ?? 0} files`,
    },
    {
      id: 'freeze', label: 'Freeze', viewId: 'import-freeze',
      done: frozenCount > 0,
      hint: `${frozenCount} frozen`,
    },
    {
      id: 'build', label: 'Build', viewId: 'build-test-pack',
      done: (bundle?.builds.length ?? 0) > 0,
      hint: `${bundle?.builds.length ?? 0} builds`,
    },
    {
      id: 'test', label: 'Test', viewId: 'build-test-pack',
      done: passCount > 0,
      hint: `${passCount}/${bundle?.testRuns.length ?? 0} pass`,
    },
    {
      id: 'flash', label: 'Flash', viewId: 'bridge',
      done: flashedCount > 0,
      hint: `${flashedCount} units`,
    },
    {
      id: 'release', label: 'Release', viewId: 'build-test-pack',
      done: frozenCount > 0 && passCount > 0,
      hint: 'pack gate',
    },
  ];

  const Icon = (done: boolean): LucideIcon => (done ? CheckCircle2 : Circle);
  const doneCount = stages.filter((s) => s.done).length;
  const progress = stages.length === 0 ? 0 : doneCount / stages.length;

  // Legacy discipline studios, grouped under the lifecycle stage they serve.
  // They remain available during migration; new work lands in the stage views.
  const studioGroups: { label: string; items: { viewId: string; label: string }[] }[] = [
    {
      label: 'Design studios',
      items: [
        { viewId: 'requirements', label: 'Requirements' },
        { viewId: 'component-library', label: 'Components' },
        { viewId: 'schematic-editor', label: 'Schematic' },
        { viewId: 'board-designer', label: 'PCB' },
        { viewId: 'mechanical-studio', label: 'Mechanical' },
        { viewId: 'firmware-studio', label: 'Firmware' },
        { viewId: 'bom', label: 'BOM (legacy)' },
      ],
    },
    {
      label: 'Verify studios',
      items: [
        { viewId: 'pcb-drc', label: 'DRC' },
        { viewId: 'validation-studio', label: 'Validation' },
        { viewId: 'requirement-coverage', label: 'Coverage' },
        { viewId: 'assembly-stack', label: 'Assembly' },
      ],
    },
    {
      label: 'Release studios',
      items: [
        { viewId: 'blueprint-sheets', label: 'Blueprints' },
        { viewId: 'exports', label: 'Exports' },
        { viewId: 'factory-builder', label: 'Factory Pkg' },
        { viewId: 'revisions', label: 'Revisions' },
        { viewId: 'releases', label: 'Releases' },
      ],
    },
  ];

  return (
    <nav aria-label="Product lifecycle" className="shrink-0 border-b border-slate-200 bg-white px-3 py-1.5">
      <ol className="flex flex-wrap items-center gap-1">
        {stages.map((stage, i) => {
          const StageIcon = Icon(stage.done);
          const active = stage.viewId === activeView;
          return (
            <li key={stage.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveView(stage.viewId)}
                aria-current={active ? 'step' : undefined}
                className={`relative inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${
                  active ? 'text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {active ? (
                  <motion.span
                    layoutId="lifecycle-active-stage"
                    className="absolute inset-0 bg-slate-900"
                    transition={{ duration: reduceMotion ? 0 : 0.25, ease: HS_EASE }}
                    aria-hidden="true"
                  />
                ) : null}
                <StageIcon className={`relative h-3.5 w-3.5 ${stage.done && !active ? 'text-emerald-700' : ''}`} />
                <span className="relative">{stage.label}</span>
                <span className={`relative tabular-nums ${active ? 'text-slate-300' : 'text-slate-500'}`}>{stage.hint}</span>
              </button>
              {i < stages.length - 1 ? <span aria-hidden className="text-slate-300">→</span> : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-1.5 h-0.5 w-full bg-slate-200" role="presentation">
        <motion.div
          className="h-full origin-left bg-slate-900"
          initial={false}
          animate={{ scaleX: progress }}
          transition={{ duration: reduceMotion ? 0 : 0.4, ease: HS_EASE }}
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        {studioGroups.map((group) => (
          <span key={group.label} className="inline-flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{group.label}</span>
            {group.items.map((item) => (
              <button
                key={item.viewId}
                type="button"
                onClick={() => setActiveView(item.viewId)}
                aria-current={item.viewId === activeView ? 'page' : undefined}
                className={`rounded px-1.5 py-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${
                  item.viewId === activeView
                    ? 'bg-slate-200 font-semibold text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </span>
        ))}
      </div>
    </nav>
  );
};
