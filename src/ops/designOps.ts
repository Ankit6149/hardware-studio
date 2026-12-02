/**
 * Typed design operations: the single mutation layer shared by the studio
 * UI today and MCP tools next. Pure and fail-closed — an operation that
 * cannot be applied returns blockers and the input state unchanged.
 * Electrical validity itself stays with builder/compose; operations only
 * guard identity-level invariants (known blocks, known endpoints,
 * duplicate wires) before composition ever runs.
 */

import { findBlock } from '../builder/blocks';
import { compose } from '../builder/compose';
import type { SignalWire } from '../builder/compose';

export interface PanelParams {
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
  usbCutout: boolean;
  screwHoles: boolean;
}

export interface DesignState {
  blockIds: string[];
  wires: SignalWire[];
  panel: PanelParams;
}

export const EMPTY_DESIGN: DesignState = {
  blockIds: [],
  wires: [],
  panel: { widthMm: 70, heightMm: 50, cornerRadiusMm: 3, usbCutout: true, screwHoles: true },
};

export type DesignOperation =
  | { type: 'design.loadTemplate'; blockIds: string[]; wires: SignalWire[] }
  | { type: 'design.addBlock'; blockId: string }
  | { type: 'design.removeBlock'; blockId: string }
  | { type: 'design.connect'; from: string; to: string }
  | { type: 'design.disconnect'; from: string; to: string }
  | { type: 'design.setPanel'; panel: Partial<PanelParams> }
  | { type: 'design.reset' };

export type OperationActor = 'ui' | 'mcp' | 'system';

export interface OperationIssue {
  code: string;
  message: string;
}

export interface OperationResult {
  ok: boolean;
  state: DesignState;
  blockers: OperationIssue[];
  summary: string;
}

export interface AuditEntry {
  seq: number;
  at: string;
  actor: OperationActor;
  op: string;
  ok: boolean;
  summary: string;
}

function fail(state: DesignState, code: string, message: string, summary: string): OperationResult {
  return { ok: false, state, blockers: [{ code, message }], summary };
}

function endpointsOf(state: DesignState): Set<string> {
  return new Set(compose(state.blockIds).endpoints);
}

export function applyOperation(state: DesignState, op: DesignOperation): OperationResult {
  switch (op.type) {
    case 'design.reset':
      return { ok: true, state: EMPTY_DESIGN, blockers: [], summary: 'Design reset' };

    case 'design.loadTemplate': {
      for (const id of op.blockIds) {
        if (!findBlock(id)) {
          return fail(state, 'unknown-block', `Template references unknown block "${id}".`, 'Template refused');
        }
      }
      const next: DesignState = { ...state, blockIds: [...op.blockIds], wires: [] };
      const endpoints = endpointsOf(next);
      for (const w of op.wires) {
        if (!endpoints.has(w.from) || !endpoints.has(w.to)) {
          return fail(state, 'unknown-endpoint', `Template wire ${w.from} -> ${w.to} uses an unknown endpoint.`, 'Template refused');
        }
      }
      next.wires = op.wires.map((w) => ({ ...w }));
      return { ok: true, state: next, blockers: [], summary: `Loaded template (${op.blockIds.length} blocks, ${op.wires.length} wires)` };
    }

    case 'design.addBlock': {
      if (!findBlock(op.blockId)) {
        return fail(state, 'unknown-block', `Unknown block "${op.blockId}".`, 'Add block refused');
      }
      if (state.blockIds.includes(op.blockId)) {
        return fail(state, 'duplicate-block', `Block "${op.blockId}" is already in the design.`, 'Add block refused');
      }
      return {
        ok: true,
        state: { ...state, blockIds: [...state.blockIds, op.blockId] },
        blockers: [],
        summary: `Added ${op.blockId}`,
      };
    }

    case 'design.removeBlock': {
      if (!state.blockIds.includes(op.blockId)) {
        return fail(state, 'block-absent', `Block "${op.blockId}" is not in the design.`, 'Remove block refused');
      }
      const blockIds = state.blockIds.filter((id) => id !== op.blockId);
      const endpoints = new Set(compose(blockIds).endpoints);
      const wires = state.wires.filter((w) => endpoints.has(w.from) && endpoints.has(w.to));
      return {
        ok: true,
        state: { ...state, blockIds, wires },
        blockers: [],
        summary: `Removed ${op.blockId}${wires.length !== state.wires.length ? ` and ${state.wires.length - wires.length} wire(s) to it` : ''}`,
      };
    }

    case 'design.connect': {
      if (op.from === op.to) {
        return fail(state, 'self-wire', 'A wire cannot connect an endpoint to itself.', 'Connect refused');
      }
      const endpoints = endpointsOf(state);
      if (!endpoints.has(op.from)) {
        return fail(state, 'unknown-endpoint', `Unknown endpoint "${op.from}". Add its block first.`, 'Connect refused');
      }
      if (!endpoints.has(op.to)) {
        return fail(state, 'unknown-endpoint', `Unknown endpoint "${op.to}". Add its block first.`, 'Connect refused');
      }
      if (state.wires.some((w) => (w.from === op.from && w.to === op.to) || (w.from === op.to && w.to === op.from))) {
        return fail(state, 'duplicate-wire', `${op.from} and ${op.to} are already wired.`, 'Connect refused');
      }
      return {
        ok: true,
        state: { ...state, wires: [...state.wires, { from: op.from, to: op.to }] },
        blockers: [],
        summary: `Wired ${op.from} -> ${op.to}`,
      };
    }

    case 'design.disconnect': {
      const wires = state.wires.filter(
        (w) => !((w.from === op.from && w.to === op.to) || (w.from === op.to && w.to === op.from)),
      );
      if (wires.length === state.wires.length) {
        return fail(state, 'wire-absent', `No wire between ${op.from} and ${op.to}.`, 'Disconnect refused');
      }
      return { ok: true, state: { ...state, wires }, blockers: [], summary: `Removed wire ${op.from} -> ${op.to}` };
    }

    case 'design.setPanel': {
      const panel = { ...state.panel, ...op.panel };
      for (const key of ['widthMm', 'heightMm', 'cornerRadiusMm'] as const) {
        if (!Number.isFinite(panel[key]) || panel[key] < 0) {
          return fail(state, 'invalid-panel', `Panel ${key} must be a finite number >= 0.`, 'Panel change refused');
        }
      }
      if (panel.widthMm === 0 || panel.heightMm === 0) {
        return fail(state, 'invalid-panel', 'Panel width and height must be greater than zero.', 'Panel change refused');
      }
      return { ok: true, state: { ...state, panel }, blockers: [], summary: 'Panel parameters updated' };
    }
  }
}

export function makeAuditEntry(
  seq: number,
  actor: OperationActor,
  op: DesignOperation,
  result: OperationResult,
  at: string,
): AuditEntry {
  return { seq, at, actor, op: op.type, ok: result.ok, summary: result.summary };
}
