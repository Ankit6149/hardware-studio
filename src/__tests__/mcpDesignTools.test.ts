import { describe, expect, it } from 'vitest';
import {
  approveDesignProposal,
  gateApplyDesignProposal,
  listDesignTools,
  proposeDesignOperation,
  rejectDesignProposal,
} from '../mcp/designTools';
import { EMPTY_DESIGN } from '../ops/designOps';
import { useDesignStore } from '../store/designStore';
import { useProposalStore } from '../store/proposalStore';

describe('MCP design proposal boundary', () => {
  it('proposals are dry-run validated and never mutate at proposal time', () => {
    const bad = proposeDesignOperation(EMPTY_DESIGN, { type: 'design.addBlock', blockId: 'nope' }, 'agent', 'p-bad', 't');
    expect(bad.ok).toBe(false);
    expect(bad.proposal).toBeNull();
    const good = proposeDesignOperation(EMPTY_DESIGN, { type: 'design.addBlock', blockId: 'led-gpio' }, 'agent', 'p-1', 't');
    expect(good.ok).toBe(true);
    expect(good.proposal?.status).toBe('pending');
  });

  it('apply is blocked without host approval and approval is consumed once', () => {
    const { proposal } = proposeDesignOperation(
      EMPTY_DESIGN, { type: 'design.addBlock', blockId: 'led-gpio' }, 'agent', 'p-2', 't',
    );
    expect(proposal).not.toBeNull();
    const unapproved = gateApplyDesignProposal(proposal!);
    expect(unapproved.ok).toBe(false);
    expect(unapproved.blockers[0].code).toBe('not-approved');

    const approved = approveDesignProposal(proposal!, 'human');
    const applied = gateApplyDesignProposal(approved);
    expect(applied.ok).toBe(true);
    expect(applied.proposal.status).toBe('applied');
    const replay = gateApplyDesignProposal(applied.proposal);
    expect(replay.ok).toBe(false);
    expect(replay.blockers[0].code).toBe('already-applied');

    const rejected = rejectDesignProposal(proposal!, 'human');
    expect(gateApplyDesignProposal(rejected).ok).toBe(false);
  });

  it('tool descriptors expose no approval tool', () => {
    const names = listDesignTools().map((t) => t.name);
    expect(names).toContain('design_propose_operation');
    expect(names).toContain('design_apply_proposal');
    expect(names.some((n) => n.includes('approve'))).toBe(false);
  });

  it('store flow: propose -> (apply blocked) -> approve -> apply changes design as actor mcp', () => {
    useDesignStore.getState().dispatch({ type: 'design.reset' }, 'system');
    const store = useProposalStore.getState();
    const proposed = store.propose({ type: 'design.addBlock', blockId: 'led-gpio' }, 'test-client');
    expect(proposed.ok).toBe(true);
    const id = useProposalStore.getState().proposals.at(-1)!.id;

    expect(useProposalStore.getState().apply(id).ok).toBe(false);
    expect(useDesignStore.getState().design.blockIds).not.toContain('led-gpio');

    useProposalStore.getState().approve(id, 'tester');
    const applied = useProposalStore.getState().apply(id);
    expect(applied.ok).toBe(true);
    expect(useDesignStore.getState().design.blockIds).toContain('led-gpio');
    const audit = useDesignStore.getState().audit;
    expect(audit.at(-1)?.actor).toBe('mcp');
    expect(useProposalStore.getState().apply(id).ok).toBe(false);
  });
});
