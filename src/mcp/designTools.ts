/**
 * MCP-facing design tools over the operation layer.
 *
 * Boundary (same as docs/mcp/SECURITY.md): an MCP client may READ design
 * state and PROPOSE operations. It can never approve its own proposal:
 * approval is a host-only function the studio UI calls after a human
 * reviews the diff, and apply consumes that approval exactly once.
 * Every proposal is dry-run validated at proposal time and re-validated
 * by the operation layer at apply time.
 */

import { applyOperation } from '../ops/designOps';
import type { DesignOperation, DesignState, OperationIssue } from '../ops/designOps';

export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'applied';

export interface DesignProposal {
  id: string;
  op: DesignOperation;
  summary: string;
  status: ProposalStatus;
  proposedBy: string;
  createdAt: string;
  reviewedBy?: string;
}

export interface ProposalResult {
  ok: boolean;
  proposal: DesignProposal | null;
  blockers: OperationIssue[];
}

export function proposeDesignOperation(
  state: DesignState,
  op: DesignOperation,
  proposedBy: string,
  id: string,
  at: string,
): ProposalResult {
  const dryRun = applyOperation(state, op);
  if (!dryRun.ok) return { ok: false, proposal: null, blockers: dryRun.blockers };
  return {
    ok: true,
    blockers: [],
    proposal: {
      id, op, summary: dryRun.summary, status: 'pending', proposedBy, createdAt: at,
    },
  };
}

/** HOST-ONLY. Never expose as an MCP tool. */
export function approveDesignProposal(proposal: DesignProposal, reviewer: string): DesignProposal {
  if (proposal.status !== 'pending') return proposal;
  return { ...proposal, status: 'approved', reviewedBy: reviewer };
}

export function rejectDesignProposal(proposal: DesignProposal, reviewer: string): DesignProposal {
  if (proposal.status !== 'pending' && proposal.status !== 'approved') return proposal;
  return { ...proposal, status: 'rejected', reviewedBy: reviewer };
}

export interface ApplyProposalResult {
  ok: boolean;
  proposal: DesignProposal;
  blockers: OperationIssue[];
}

/**
 * Gate for applying: only an approved proposal may apply, approval is
 * consumed (status becomes 'applied'), and replay is refused. The
 * caller performs the actual dispatch only when this returns ok.
 */
export function gateApplyDesignProposal(proposal: DesignProposal): ApplyProposalResult {
  if (proposal.status === 'applied') {
    return {
      ok: false, proposal,
      blockers: [{ code: 'already-applied', message: `Proposal ${proposal.id} was already applied; approvals are consumed once.` }],
    };
  }
  if (proposal.status !== 'approved') {
    return {
      ok: false, proposal,
      blockers: [{ code: 'not-approved', message: `Proposal ${proposal.id} is ${proposal.status}; a human must approve it in the studio first.` }],
    };
  }
  return { ok: true, proposal: { ...proposal, status: 'applied' }, blockers: [] };
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const OPERATION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    type: {
      type: 'string',
      enum: [
        'design.loadTemplate', 'design.addBlock', 'design.removeBlock',
        'design.connect', 'design.disconnect', 'design.setPanel', 'design.reset',
      ],
    },
    blockId: { type: 'string' },
    blockIds: { type: 'array', items: { type: 'string' } },
    from: { type: 'string' },
    to: { type: 'string' },
    wires: {
      type: 'array',
      items: {
        type: 'object',
        properties: { from: { type: 'string' }, to: { type: 'string' } },
        required: ['from', 'to'],
      },
    },
    panel: { type: 'object' },
  },
  required: ['type'],
};

export function listDesignTools(): McpToolDescriptor[] {
  return [
    {
      name: 'design_get_state',
      description: 'Read the current Builder design (blocks, wires, panel). Read-only; returns missing work as missing.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'design_propose_operation',
      description: 'Propose a design operation for human review. Creates a pending proposal only — it never mutates the design. A human must approve in Hardware Studio before design_apply_proposal can run.',
      inputSchema: {
        type: 'object',
        properties: { operation: OPERATION_SCHEMA, proposedBy: { type: 'string' } },
        required: ['operation'],
      },
    },
    {
      name: 'design_list_proposals',
      description: 'List design proposals and their review status.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'design_apply_proposal',
      description: 'Apply a proposal ONLY if a human already approved it in the studio host. Self-approval is impossible: approval is not an MCP tool and cannot be passed as an argument.',
      inputSchema: {
        type: 'object',
        properties: { proposalId: { type: 'string' } },
        required: ['proposalId'],
      },
    },
  ];
}
