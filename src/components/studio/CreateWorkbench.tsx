'use client';

import React from 'react';
import { ArrowRight, Hammer } from 'lucide-react';
import { Button } from '../../ui/Button';
import { PRODUCT_TEMPLATES } from '../../builder/templates';
import { useDesignStore } from '../../store/designStore';
import { useProjectStore } from '../../store/projectStore';
import { BuilderWorkbench } from './BuilderWorkbench';
import { BRINGUP_PROCEDURE_ID, generateBringupProcedure } from '../../builder/procedures';
import { useRecordStore } from '../../store/recordStore';
import { ProposalInbox } from './ProposalInbox';

/**
 * Create: the front door. Pick a working template and you are designing;
 * import stays one click away for existing KiCad/Fusion projects.
 */
export const CreateWorkbench: React.FC = () => {
  const dispatch = useDesignStore((s) => s.dispatch);
  const audit = useDesignStore((s) => s.audit);
  const design = useDesignStore((s) => s.design);
  const bundle = useRecordStore((s) => s.bundle);
  const addProcedure = useRecordStore((s) => s.addProcedure);
  const hasBringup = (bundle?.procedures ?? []).some((p) => p.id === BRINGUP_PROCEDURE_ID);
  const setActiveView = useProjectStore((s) => s.setActiveView);
  const [activeTemplate, setActiveTemplate] = React.useState<string>('sensor-node');

  const load = (id: string): void => {
    const template = PRODUCT_TEMPLATES.find((t) => t.id === id);
    if (!template) return;
    const result = dispatch({ type: 'design.loadTemplate', blockIds: template.blockIds, wires: template.wires });
    if (result.ok) setActiveTemplate(id);
  };
  const template = PRODUCT_TEMPLATES.find((t) => t.id === activeTemplate);

  return (
    <section className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-4 py-4">
      <div className="mx-auto max-w-6xl">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-slate-950">Create a product</h1>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
          Start from a working design and change it. Blocks are real reference
          circuits: the composer generates a KiCad netlist and BOM, re-parses
          and ERC-checks its own output, and refuses invalid wiring. Already
          designing in KiCad or Fusion?{' '}
          <button
            type="button"
            onClick={() => setActiveView('import-freeze')}
            className="font-medium text-slate-900 underline decoration-slate-400 underline-offset-4"
          >
            Import an existing project instead
          </button>
          .
        </p>

        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Product templates">
          {PRODUCT_TEMPLATES.map((t) => (
            <Button
              key={t.id}
              variant={t.id === activeTemplate ? 'primary' : 'secondary'}
              icon={<Hammer className="h-3.5 w-3.5" />}
              onClick={() => load(t.id)}
            >
              {t.name}
            </Button>
          ))}
        </div>
        {template ? (
          <p aria-live="polite" className="mt-2 max-w-3xl text-xs leading-5 text-slate-700">
            {template.description} <span className="font-medium text-slate-900">Next:</span> {template.nextStep}
          </p>
        ) : null}
        {audit.length > 0 ? (
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Last change: {audit[audit.length - 1].summary} · {audit.length} operation(s) recorded (Undo available in Builder).
          </p>
        ) : null}

        <div className="mt-4 border-t border-slate-900 pt-1">
          <BuilderWorkbench />
        </div>

        <ProposalInbox />

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            disabled={hasBringup}
            onClick={() => addProcedure(generateBringupProcedure(design.blockIds, bundle?.product.id))}
          >
            {hasBringup ? 'Bring-up procedure added' : 'Add guided bring-up test procedure'}
          </Button>
          <span className="text-xs leading-5 text-slate-600">
            Rail measurements and steps derived from the blocks in this design; record runs in Build, Test &amp; Pack.
          </span>
        </div>

        <p className="mt-2 flex items-center gap-1.5 text-xs leading-5 text-slate-600">
          When Compose and ERC pass above, pin the generated files, then freeze them as a revision.
          <button
            type="button"
            onClick={() => setActiveView('import-freeze')}
            className="inline-flex items-center gap-1 font-medium text-slate-900 underline decoration-slate-400 underline-offset-4"
          >
            Go to Import &amp; Freeze <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </p>
      </div>
    </section>
  );
};
