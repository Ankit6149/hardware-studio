import { create } from 'zustand';
import { applyOperation, EMPTY_DESIGN, makeAuditEntry } from '../ops/designOps';
import type { AuditEntry, DesignOperation, DesignState, OperationActor, OperationResult } from '../ops/designOps';

export interface DesignStoreState {
  design: DesignState;
  audit: AuditEntry[];
  /** Undo stack of prior design states (successful operations only). */
  history: DesignState[];
  lastResult: OperationResult | null;
  dispatch: (op: DesignOperation, actor?: OperationActor) => OperationResult;
  undo: () => void;
}

export const useDesignStore = create<DesignStoreState>()((set, get) => ({
  design: {
    ...EMPTY_DESIGN,
    blockIds: ['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio', 'button-gpio'],
  },
  audit: [],
  history: [],
  lastResult: null,

  dispatch: (op, actor = 'ui') => {
    const { design, audit, history } = get();
    const result = applyOperation(design, op);
    const entry = makeAuditEntry(audit.length + 1, actor, op, result, new Date().toISOString());
    if (result.ok) {
      set({
        design: result.state,
        history: [...history.slice(-49), design],
        audit: [...audit.slice(-199), entry],
        lastResult: result,
      });
    } else {
      set({ audit: [...audit.slice(-199), entry], lastResult: result });
    }
    return result;
  },

  undo: () => {
    const { history, audit } = get();
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    set({
      design: previous,
      history: history.slice(0, -1),
      audit: [
        ...audit.slice(-199),
        {
          seq: audit.length + 1,
          at: new Date().toISOString(),
          actor: 'ui',
          op: 'design.undo',
          ok: true,
          summary: 'Undid last design operation',
        },
      ],
    });
  },
}));
