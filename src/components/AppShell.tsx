import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { useProjectStore } from '../store/projectStore';
import { useStorageHealthStore } from '../store/storageHealthStore';
import { getNavigationItem, isCanvasNavigationItem, NavigationSurface } from '../lib/navigationRegistry';
import {
  getStudioPathForView,
  getStudioViewForLegacyHash,
  getStudioViewForPath,
  isStudioPath,
} from '../lib/studioRoutes';
import { useFeedback } from './feedback/FeedbackProvider';
import { RECOVER_TO_DASHBOARD_KEY } from '../lib/reliability';
import { TopBar } from './TopBar';
import { StudioProjectDrawer, StudioWorkbenchTabs } from './StudioWorkbenchNavigation';
import { BlueprintCanvas } from './BlueprintCanvas';
import { PropertiesPanel } from './PropertiesPanel';
import { ProductVisualizer } from './ProductVisualizer';
import { ProjectDashboard } from './ProjectDashboard';
import { ProductStudio } from './product/ProductStudio';
import { EngineeringFirmwareWorkbench } from './firmware/EngineeringFirmwareWorkbench';
import { UnifiedValidationWorkbench } from './studio/UnifiedValidationWorkbench';
import { UnifiedMechanicalWorkbench } from './studio/UnifiedWorkbenchAdapters';
import { ElectronicsWorkspace, ELECTRONICS_WORKSPACE_VIEW_IDS } from './studio/ElectronicsWorkspace';
import { UnifiedReleaseWorkbench } from './release/UnifiedReleaseWorkbench';
import { CreateWorkbench } from './studio/CreateWorkbench';
import { ImportFreezeWorkbench } from './studio/ImportFreezeWorkbench';
import { BuildTestPackWorkbench } from './studio/BuildTestPackWorkbench';
import { BridgeWorkbench } from './studio/BridgeWorkbench';
import { BuilderWorkbench } from './studio/BuilderWorkbench';
import { LifecycleRail } from './studio/LifecycleRail';
import { RecordInspector } from './studio/RecordInspector';
import { ViewTransition } from '../ui/motion';

function renderSurface(surface: NavigationSurface, viewId: string): React.ReactNode {
  if (ELECTRONICS_WORKSPACE_VIEW_IDS.has(viewId)) return <ElectronicsWorkspace />;

  switch (surface) {
    case 'dashboard': return <ProjectDashboard />;
    case 'create': return <CreateWorkbench />;
    case 'import-freeze': return <ImportFreezeWorkbench />;
    case 'build-test-pack': return <BuildTestPackWorkbench />;
    case 'bridge': return <BridgeWorkbench />;
    case 'builder': return <BuilderWorkbench />;
    case 'legacy-blueprint': return <BlueprintCanvas />;
    case 'product-studio': return <ProductStudio initialMode={viewId} />;
    case 'readiness': return <UnifiedReleaseWorkbench mode="readiness" />;
    case 'mechanical-canvas': return <UnifiedMechanicalWorkbench defaultMode="canvas" />;
    case 'mechanical-assembly': return <UnifiedMechanicalWorkbench defaultMode="assembly" />;
    case 'firmware-modules': return <EngineeringFirmwareWorkbench initialMode={viewId === 'firmware-evidence' ? 'evidence' : 'modules'} />;
    case 'firmware-state-machine': return <EngineeringFirmwareWorkbench initialMode="state-machine" />;
    case 'firmware-hardware-map': return <EngineeringFirmwareWorkbench initialMode="hardware-map" />;
    case 'firmware-source': return <EngineeringFirmwareWorkbench initialMode="source" />;
    case 'validation-tests': return <UnifiedValidationWorkbench initialMode="tests" />;
    case 'validation-coverage': return <UnifiedValidationWorkbench initialMode="coverage" />;
    case 'validation-factory-qa': return <UnifiedValidationWorkbench initialMode="factory-qa" />;
    case 'blueprint-sheets': return <UnifiedReleaseWorkbench mode="drawings" />;
    case 'exports': return <UnifiedReleaseWorkbench mode="outputs" />;
    case 'revisions': return <UnifiedReleaseWorkbench mode="snapshots" />;
    case 'factory-builder': return <UnifiedReleaseWorkbench mode="factory" />;
    case 'component-library':
    case 'schematic-editor':
    case 'power-budget':
    case 'pin-map':
    case 'bom':
    case 'board-designer':
    case 'board-studio':
    case 'pcb-constraints':
      return <ElectronicsWorkspace />;
  }
}

const UnavailableWorkspace: React.FC<{ viewId: string; onReturn: () => void }> = ({ viewId, onReturn }) => (
  <section className="flex h-full min-h-0 flex-1 items-center justify-center bg-[#f7f5ef] px-6 py-10">
    <div className="w-full max-w-lg border border-amber-300 bg-white p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center bg-amber-50 text-amber-700"><AlertTriangle className="h-4 w-4" aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-amber-800">Workspace unavailable</p>
          <h1 className="mt-1 text-lg font-semibold tracking-tight text-slate-950">This view is not registered.</h1>
          <p className="mt-2 text-xs leading-5 text-slate-600">The saved view ID <code className="bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-800">{viewId}</code> does not match a current Hardware Studio workbench. No project data was changed.</p>
          <button type="button" onClick={onReturn} className="mt-4 inline-flex min-h-9 items-center gap-2 bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-500/70 focus:ring-offset-1">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Return to project home
          </button>
        </div>
      </div>
    </div>
  </section>
);

export const AppShell: React.FC = () => {
  const activeView = useProjectStore((state) => state.activeView);
  const hydrateProjectRepository = useProjectStore((state) => state.hydrateProjectRepository);
  const setActiveView = useProjectStore((state) => state.setActiveView);
  const storageHealth = useStorageHealthStore((state) => state.health);
  const retrySave = useCallback(() => {
    useProjectStore.getState().saveActiveProject();
  }, []);
  const { notify } = useFeedback();
  const [mounted, setMounted] = useState(false);
  const [projectDrawerOpen, setProjectDrawerOpen] = useState(true);
  const notifiedStorageState = useRef('');

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      await hydrateProjectRepository();
      if (cancelled) return;

      let targetView = getStudioViewForPath(window.location.pathname);
      const legacyHashView = getStudioViewForLegacyHash(window.location.hash);
      if (legacyHashView) {
        targetView = legacyHashView;
        const cleanPath = getStudioPathForView(legacyHashView);
        if (cleanPath) window.history.replaceState({ studioView: legacyHashView }, '', cleanPath);
      } else if (isStudioPath(window.location.pathname) && !targetView) {
        targetView = '__unknown-studio-route__';
      }

      try {
        if (window.sessionStorage.getItem(RECOVER_TO_DASHBOARD_KEY) === '1') {
          window.sessionStorage.removeItem(RECOVER_TO_DASHBOARD_KEY);
          targetView = 'dashboard';
          window.history.replaceState({ studioView: 'dashboard' }, '', '/studio');
        }
      } catch {
        // The workspace can still load when session storage is blocked.
      }

      if (targetView) setActiveView(targetView);
      setMounted(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrateProjectRepository, setActiveView]);

  useEffect(() => {
    const handlePopState = () => {
      const routeView = getStudioViewForPath(window.location.pathname);
      if (routeView) setActiveView(routeView);
      else if (isStudioPath(window.location.pathname)) setActiveView('__unknown-studio-route__');
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setActiveView]);

  useEffect(() => {
    if (!mounted) return;
    const cleanPath = getStudioPathForView(activeView);
    if (!cleanPath) return;
    if (window.location.pathname === cleanPath && !window.location.hash) return;
    window.history.pushState({ studioView: activeView }, '', cleanPath);
  }, [activeView, mounted]);

  useEffect(() => {
    if (!['failed', 'unavailable', 'memory-fallback'].includes(storageHealth.status)) return;
    const signature = `${storageHealth.status}:${storageHealth.errorCode || ''}:${storageHealth.message}`;
    if (notifiedStorageState.current === signature) return;
    notifiedStorageState.current = signature;

    notify({
      tone: storageHealth.status === 'memory-fallback' ? 'warning' : 'error',
      title: storageHealth.status === 'memory-fallback' ? 'Project is memory-only' : 'Project save needs attention',
      detail: [storageHealth.message, storageHealth.guidance].filter(Boolean).join(' '),
      durationMs: 0,
      actionLabel: 'Retry save',
      onAction: retrySave,
    });
  }, [notify, retrySave, storageHealth]);

  const activeNavigationItem = getNavigationItem(activeView);
  const isCanvasView = isCanvasNavigationItem(activeNavigationItem);
  const showVisualizer = Boolean(activeNavigationItem?.showVisualizer);
  const activeViewLabel = activeNavigationItem?.label || 'Workspace';

  if (!mounted) {
    return <div className="flex h-screen w-screen select-none items-center justify-center bg-[#f3f0e8] text-[11px] font-medium text-slate-500">Initializing Hardware Studio…</div>;
  }

  return (
    <div className="hs-app flex h-screen w-screen flex-col overflow-hidden font-sans text-slate-900" data-ui="hardware-studio">
      <button
        type="button"
        onClick={() => document.getElementById('workspace-main')?.focus()}
        className="sr-only z-[100] bg-slate-950 px-3 py-2 text-xs font-semibold text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to workspace
      </button>
      <TopBar />
      <StudioWorkbenchTabs drawerOpen={projectDrawerOpen} onToggleDrawer={() => setProjectDrawerOpen((value) => !value)} />
      <div className="relative flex min-h-0 flex-1 bg-[#ebe7dc]">
        <StudioProjectDrawer open={projectDrawerOpen} />
        <main id="workspace-main" tabIndex={-1} className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-[#f7f5ef] outline-none" aria-label={`${activeViewLabel} workspace`}>
          <LifecycleRail />
          <p className="sr-only" aria-live="polite" aria-atomic="true">Opened {activeViewLabel} workspace</p>
          <div className="relative flex min-h-0 flex-1">
            {showVisualizer && <ProductVisualizer />}
            <div className="relative flex h-full min-w-0 flex-1 flex-col">
              <ViewTransition viewKey={activeView} className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
                {activeNavigationItem ? renderSurface(activeNavigationItem.surface, activeView) : <UnavailableWorkspace viewId={activeView} onReturn={() => setActiveView('dashboard')} />}
              </ViewTransition>
            </div>
            {isCanvasView ? <PropertiesPanel /> : <RecordInspector />}
          </div>
        </main>
      </div>
    </div>
  );
};
