'use client';

import React, { useState } from 'react';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { BLOCKS } from '../../builder/blocks';
import { useDesignStore } from '../../store/designStore';
import { useProposalStore } from '../../store/proposalStore';

/**
 * MCP approval inbox (host side). MCP clients can only propose; a human
 * approves here, then applies. The demo proposer below stands in for an
 * external MCP client until the stdio server speaks design tools — it
 * goes through the exact same proposal path, with actor recorded.
 */
export const ProposalInbox: React.FC = () => {
  const proposals = useProposalStore((s) => s.proposals);
  const propose = useProposalStore((s) => s.propose);
  const approve = useProposalStore((s) => s.approve);
  const reject = useProposalStore((s) => s.reject);
  const apply = useProposalStore((s) => s.apply);
  const design = useDesignStore((s) => s.design);
  const [blockId, setBlockId] = useState('lipo-jst');
  const [message, setMessage] = useState<string | null>(null);

  const missingBlocks = BLOCKS.filter((b) => !design.blockIds.includes(b.id));

  return (
    <section aria-label="MCP proposal approval inbox" className="mt-10">
      <h2 className="border-b border-slate-900 pb-2 text-sm font-semibold text-slate-950">MCP proposals — human approval required</h2>
      <p className="mt-2 max-w-3xl text-xs leading-5 text-slate-600">
        AI/MCP clients can read this design and propose operations. They cannot
        approve their own proposals: approval happens here, by you, and is
        consumed once on apply. Try the loop below — it proposes exactly like
        an external MCP client would.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="text-sm">
          <span className="sr-only">Block to propose adding</span>
          <select
            value={blockId}
            onChange={(e) => setBlockId(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-500"
          >
            {missingBlocks.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <Button
          disabled={missingBlocks.length === 0}
          onClick={() => setMessage(propose({ type: 'design.addBlock', blockId }, 'demo-mcp-client').message)}
        >
          Propose as MCP client
        </Button>
        {message ? <p aria-live="polite" className="text-xs leading-5 text-slate-700">{message}</p> : null}
      </div>

      {proposals.length === 0 ? (
        <p className="mt-3 text-xs leading-5 text-slate-600">No proposals yet.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {proposals.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2 text-xs leading-5">
              <Badge variant={p.status === 'applied' ? 'success' : p.status === 'rejected' ? 'error' : p.status === 'approved' ? 'info' : 'warning'}>
                {p.status}
              </Badge>
              <span className="font-medium text-slate-900">{p.summary}</span>
              <span className="text-slate-500">by {p.proposedBy}{p.reviewedBy ? ` · reviewed by ${p.reviewedBy}` : ''}</span>
              {p.status === 'pending' ? (
                <>
                  <Button onClick={() => approve(p.id, 'studio-user')}>Approve</Button>
                  <Button onClick={() => reject(p.id, 'studio-user')}>Reject</Button>
                </>
              ) : null}
              {p.status === 'approved' ? (
                <>
                  <Button variant="primary" onClick={() => setMessage(apply(p.id).message)}>Apply</Button>
                  <Button onClick={() => reject(p.id, 'studio-user')}>Reject</Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
