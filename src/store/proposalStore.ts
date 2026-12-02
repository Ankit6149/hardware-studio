import { create } from 'zustand';
import {
  approveDesignProposal,
  gateApplyDesignProposal,
  proposeDesignOperation,
  rejectDesignProposal,
} from '../mcp/designTools';
import type { DesignProposal } from '../mcp/designTools';
import type { DesignOperation } from '../ops/designOps';
import { useDesignStore } from './designStore';

export interface ProposalStoreState {
  proposals: DesignProposal[];
  propose: (op: DesignOperation, proposedBy: string) => { ok: boolean; message: string };
  /** Host-only: called from the studio approval inbox after human review. */
  approve: (id: string, reviewer: string) => void;
  reject: (id: string, reviewer: string) => void;
  apply: (id: string) => { ok: boolean; message: string };
}

let counter = 0;

export const useProposalStore = create<ProposalStoreState>()((set, get) => ({
  proposals: [],

  propose: (op, proposedBy) => {
    counter += 1;
    const result = proposeDesignOperation(
      useDesignStore.getState().design,
      op,
      proposedBy,
      `proposal-${counter}`,
      new Date().toISOString(),
    );
    if (!result.ok || result.proposal === null) {
      return { ok: false, message: result.blockers.map((b) => b.message).join(' ') || 'Proposal refused.' };
    }
    set({ proposals: [...get().proposals, result.proposal] });
    return { ok: true, message: `Proposal ${result.proposal.id} pending human approval: ${result.proposal.summary}` };
  },

  approve: (id, reviewer) => {
    set({
      proposals: get().proposals.map((p) => (p.id === id ? approveDesignProposal(p, reviewer) : p)),
    });
  },

  reject: (id, reviewer) => {
    set({
      proposals: get().proposals.map((p) => (p.id === id ? rejectDesignProposal(p, reviewer) : p)),
    });
  },

  apply: (id) => {
    const proposal = get().proposals.find((p) => p.id === id);
    if (!proposal) return { ok: false, message: `Unknown proposal ${id}.` };
    const gate = gateApplyDesignProposal(proposal);
    if (!gate.ok) {
      return { ok: false, message: gate.blockers.map((b) => b.message).join(' ') };
    }
    const dispatched = useDesignStore.getState().dispatch(proposal.op, 'mcp');
    if (!dispatched.ok) {
      return {
        ok: false,
        message: `Design changed since proposal; apply refused: ${dispatched.blockers.map((b) => b.message).join(' ')}`,
      };
    }
    set({ proposals: get().proposals.map((p) => (p.id === id ? gate.proposal : p)) });
    return { ok: true, message: `Applied ${id}: ${dispatched.summary}` };
  },
}));
