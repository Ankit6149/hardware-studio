import { create } from 'zustand';
import type { StoreApi, UseBoundStore } from 'zustand';
import { isSha256Hex } from '../record/canonical';
import { emptyBundle, loadBundle, MapStorage, saveBundle } from '../record/repository';
import type { StorageLike } from '../record/repository';
import { freezeRevision } from '../record/revision';
import { withEvaluatedVerdict } from '../record/testRun';
import type {
  Build,
  Change,
  DesignFileRef,
  RecordBundle,
  Revision,
  TestProcedure,
  TestRun,
  TestRunVerdict,
  Unit,
} from '../record/types';

export { MapStorage };
export type { StorageLike };

/** A test run as recorded by a caller; any supplied verdict is re-derived. */
export type RecordTestRunInput = Omit<TestRun, 'verdict'> & { verdict?: TestRunVerdict };

export interface RecordStoreState {
  bundle: RecordBundle | null;
  loaded: boolean;
  loadError: string | null;
  init: (storage?: StorageLike) => void;
  addFiles: (refs: readonly DesignFileRef[]) => void;
  addDraftRevision: (rev: Revision) => void;
  freeze: (revisionId: string, files: readonly DesignFileRef[]) => Promise<void>;
  addBuild: (build: Build) => void;
  addUnit: (unit: Unit) => void;
  setUnitFirmware: (serial: string, firmwareHash: string) => void;
  addProcedure: (procedure: TestProcedure) => void;
  recordTestRun: (run: RecordTestRunInput) => void;
  addChange: (change: Change) => void;
}

/** Shared fallback so storage-less use behaves like one localStorage. */
const fallbackStorage = new MapStorage();

export function defaultStorage(): StorageLike {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Accessing localStorage can throw (privacy mode); fall back to memory.
  }
  return fallbackStorage;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createRecordStore(): UseBoundStore<StoreApi<RecordStoreState>> {
  let activeStorage: StorageLike | null = null;

  const storage = (): StorageLike => activeStorage ?? defaultStorage();

  return create<RecordStoreState>()((set, get) => {
    /**
     * Persist-then-set: the next bundle is written to storage first and only
     * becomes in-memory state after the write succeeds. On failure the
     * previous bundle is kept untouched and loadError reports the problem.
     */
    const commit = (next: RecordBundle): boolean => {
      try {
        saveBundle(storage(), next);
      } catch (error) {
        set({ loadError: errorMessage(error) });
        return false;
      }
      set({ bundle: next, loaded: true, loadError: null });
      return true;
    };

    const requireBundle = (): RecordBundle | null => {
      const { bundle } = get();
      if (bundle === null) {
        set({ loadError: 'Record store is not initialized; call init() first' });
        return null;
      }
      return bundle;
    };

    return {
      bundle: null,
      loaded: false,
      loadError: null,

      init: (provided?: StorageLike) => {
        activeStorage = provided ?? defaultStorage();
        let existing: RecordBundle | null;
        try {
          existing = loadBundle(activeStorage);
        } catch (error) {
          // Corrupt stored data is surfaced, never replaced with an empty bundle.
          set({ bundle: null, loaded: true, loadError: errorMessage(error) });
          return;
        }
        if (existing !== null) {
          set({ bundle: existing, loaded: true, loadError: null });
          return;
        }
        const created = emptyBundle({
          id: 'current-project',
          name: 'Hardware Project',
          createdAt: new Date().toISOString(),
        });
        commit(created);
      },

      addFiles: (refs) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        const seen = new Set(bundle.files.map((file) => file.id));
        const additions: DesignFileRef[] = [];
        for (const ref of refs) {
          if (!seen.has(ref.id)) {
            seen.add(ref.id);
            additions.push({ ...ref });
          }
        }
        if (additions.length === 0) return;
        commit({ ...bundle, files: [...bundle.files, ...additions] });
      },

      addDraftRevision: (rev) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        commit({ ...bundle, revisions: [...bundle.revisions, rev] });
      },

      freeze: async (revisionId, files) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        const draft = bundle.revisions.find((revision) => revision.id === revisionId);
        if (draft === undefined) {
          const message = `Revision "${revisionId}" not found`;
          set({ loadError: message });
          throw new Error(message);
        }
        let frozen: Revision;
        try {
          frozen = await freezeRevision(draft, files);
        } catch (error) {
          set({ loadError: errorMessage(error) });
          throw error;
        }
        const knownFileIds = new Set(bundle.files.map((file) => file.id));
        const newFiles = files
          .filter((file) => !knownFileIds.has(file.id))
          .map((file) => ({ ...file }));
        commit({
          ...bundle,
          files: [...bundle.files, ...newFiles],
          revisions: bundle.revisions.map((revision) =>
            revision.id === revisionId ? frozen : revision,
          ),
        });
      },

      addBuild: (build) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        commit({ ...bundle, builds: [...bundle.builds, { ...build }] });
      },

      addUnit: (unit) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        const duplicate = bundle.units.some(
          (existing) => existing.buildId === unit.buildId && existing.serial === unit.serial,
        );
        if (duplicate) {
          throw new Error(
            `Unit serial "${unit.serial}" already exists in build "${unit.buildId}"`,
          );
        }
        commit({ ...bundle, units: [...bundle.units, { ...unit }] });
      },

      setUnitFirmware: (serial, firmwareHash) => {
        const bundle = requireBundle();
        if (bundle === null) {
          throw new Error('Record store is not initialized; call init() first');
        }
        const unit = bundle.units.find((existing) => existing.serial === serial);
        if (unit === undefined) {
          throw new Error(`Unknown unit serial: ${serial}`);
        }
        if (!isSha256Hex(firmwareHash)) {
          throw new Error(
            `Invalid firmware hash (expected 64-character hex SHA-256): ${firmwareHash}`,
          );
        }
        if (unit.firmwareHash === firmwareHash) return;
        commit({
          ...bundle,
          units: bundle.units.map((existing) =>
            existing === unit ? { ...existing, firmwareHash } : existing,
          ),
        });
      },

      addProcedure: (procedure) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        commit({ ...bundle, procedures: [...bundle.procedures, { ...procedure }] });
      },

      recordTestRun: (run) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        const evaluated = withEvaluatedVerdict({ ...run, verdict: run.verdict ?? 'blocked' });
        commit({ ...bundle, testRuns: [...bundle.testRuns, evaluated] });
      },

      addChange: (change) => {
        const bundle = requireBundle();
        if (bundle === null) return;
        if (change.title.trim() === '') {
          throw new Error('Change title must not be empty');
        }
        if (bundle.changes.some((existing) => existing.id === change.id)) {
          throw new Error(`Change "${change.id}" already exists`);
        }
        commit({ ...bundle, changes: [...bundle.changes, { ...change }] });
      },
    };
  });
}

export const useRecordStore = createRecordStore();
export const recordStore = useRecordStore;
export default useRecordStore;
