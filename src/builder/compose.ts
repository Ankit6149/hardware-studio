/**
 * Builder Mode composer: instantiate catalog blocks into one design.
 *
 * Responsibilities, in order:
 *  1. Resolve block ids (fail-closed: an unknown id is an `error` and no
 *     netlist is emitted — a partial design must never look complete).
 *  2. Assign unique references per prefix (U1, U2, R1…) in input order.
 *     Duplicate block ids are allowed; instance N>1 namespaces its local
 *     nets as `/BLK_<id>-N_<role>` so two LED blocks never short together.
 *  3. Merge nets: global rails by name; every other netRole becomes the
 *     block-local net `/BLK_<instance>_<role>`.
 *  4. Validate rails from pin data: a `power_out` pin sources its rail,
 *     any other pin on the rail consumes it. A consumed 5V/3V3/VBAT rail
 *     with no source is blocker `rail-not-driven:<rail>`; more than one
 *     source on a 5V/3V3/VBAT rail is blocker
 *     `duplicate-power-source:<rail>`. GND is exempt from the duplicate
 *     rule — multiple returns (USB shell, battery −) are normal.
 *  5. Emit a KiCad S-expression netlist in the exact dialect parsed by
 *     `parseKiCadNetlist` in `src/import/netlist.ts`, plus grouped BOM
 *     lines. Single-pin nets (exposed but unwired block signals) are
 *     named `unconnected-…`, the KiCad convention the parser exempts
 *     from its single-node-net blocker.
 *
 * `ok` is true only with no errors and no blockers. Rail blockers still
 * emit the netlist/BOM so the user can inspect and fix the design.
 */

import type { ImportIssue } from '../import/types';
import { findBlock, isGlobalRail, GLOBAL_RAILS } from './blocks';
import type { BlockDef } from './blocks';

export interface ComposedComponent {
  ref: string;
  value: string;
  footprint: string;
  mpn: string | null;
  /** Catalog block this part was instantiated from. */
  blockId: string;
}

export interface BuilderBomLine {
  /** Expanded reference list, e.g. ["R1", "R2"]. */
  refdes: string[];
  /** Grouped raw reference cell, e.g. "R1,R2". */
  rawReference: string;
  value: string;
  footprint: string;
  mpn: string | null;
  quantity: number;
}

/** An explicit signal wire between two composed endpoints, each "REF.pin" (e.g. "U1.9"). */
export interface SignalWire {
  from: string;
  to: string;
}

export interface ComposeResult {
  ok: boolean;
  errors: ImportIssue[];
  blockers: ImportIssue[];
  /** KiCad netlist text; '' when composition failed at the error level. */
  netlistText: string;
  bom: BuilderBomLine[];
  components: ComposedComponent[];
  /** Every composable endpoint "REF.pin", sorted — for wiring UIs. */
  endpoints: string[];
}

interface ComposedNode {
  ref: string;
  pin: string;
  pinFunction: string | null;
  pinType: string;
}

interface ComposedNet {
  name: string;
  nodes: ComposedNode[];
}

/** Rails that must be driven and must have exactly one source. */
const CHECKED_RAILS: readonly string[] = GLOBAL_RAILS.filter((r) => r !== 'GND');

function compareRefs(a: string, b: string): number {
  const ma = /^(\D*)(\d+)$/.exec(a);
  const mb = /^(\D*)(\d+)$/.exec(b);
  if (ma && mb) {
    return ma[1].localeCompare(mb[1]) || Number(ma[2]) - Number(mb[2]);
  }
  return a.localeCompare(b);
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function renderNetlist(components: ComposedComponent[], nets: ComposedNet[]): string {
  const lines: string[] = ['(export', '  (version "1.0")', '  (components'];
  for (const c of components) {
    const mpn =
      c.mpn === null
        ? ''
        : ` (property (name "MPN") (value ${quote(c.mpn)}))`;
    lines.push(
      `    (comp (ref ${quote(c.ref)}) (value ${quote(c.value)}) (footprint ${quote(c.footprint)})${mpn})`,
    );
  }
  lines.push('  )', '  (nets');
  nets.forEach((net, i) => {
    const nodes = net.nodes
      .map((n) => {
        const fn = n.pinFunction ? ` (pinfunction ${quote(n.pinFunction)})` : '';
        return `(node (ref ${quote(n.ref)}) (pin ${quote(n.pin)})${fn} (pintype ${quote(n.pinType)}))`;
      })
      .join(' ');
    lines.push(`    (net (code "${i + 1}") (name ${quote(net.name)}) ${nodes})`);
  });
  lines.push('  )', ')', '');
  return lines.join('\n');
}

function buildBom(components: ComposedComponent[]): BuilderBomLine[] {
  const groups = new Map<string, ComposedComponent[]>();
  for (const c of components) {
    const key = `${c.value}\u0000${c.footprint}\u0000${c.mpn ?? ''}`;
    const group = groups.get(key);
    if (group) group.push(c);
    else groups.set(key, [c]);
  }
  const bom: BuilderBomLine[] = [...groups.values()].map((group) => {
    const refdes = group.map((c) => c.ref).sort(compareRefs);
    const first = group[0];
    return {
      refdes,
      rawReference: refdes.join(','),
      value: first.value,
      footprint: first.footprint,
      mpn: first.mpn,
      quantity: group.length,
    };
  });
  bom.sort((a, b) => compareRefs(a.refdes[0], b.refdes[0]));
  return bom;
}

/** Compose catalog blocks (by id, duplicates allowed) into one design. */
export function compose(blockIds: string[], wires: SignalWire[] = []): ComposeResult {
  const errors: ImportIssue[] = [];
  const blockers: ImportIssue[] = [];
  const err = (code: string, message: string): ImportIssue => ({ severity: 'error', code, message });
  const blk = (code: string, message: string): ImportIssue => ({ severity: 'blocker', code, message });

  if (!Array.isArray(blockIds) || blockIds.length === 0) {
    return {
      ok: false,
      errors: [err('empty-build', 'No blocks selected; nothing to compose.')],
      blockers,
      netlistText: '',
      bom: [],
      components: [],
      endpoints: [],
    };
  }

  const defs: BlockDef[] = [];
  for (const id of blockIds) {
    const def = findBlock(id);
    if (!def) errors.push(err('unknown-block', `Unknown block id "${id}".`));
    else defs.push(def);
  }
  // Fail closed on any unknown id: emitting the known subset would
  // silently drop part of the requested design.
  if (errors.length > 0) {
    return { ok: false, errors, blockers, netlistText: '', bom: [], components: [], endpoints: [] };
  }

  const counters = new Map<string, number>();
  const instanceCounts = new Map<string, number>();
  const components: ComposedComponent[] = [];
  const netsByName = new Map<string, ComposedNode[]>();

  for (const def of defs) {
    const n = (instanceCounts.get(def.id) ?? 0) + 1;
    instanceCounts.set(def.id, n);
    const instance = n === 1 ? def.id : `${def.id}-${n}`;

    for (const part of def.parts) {
      const next = (counters.get(part.refPrefix) ?? 0) + 1;
      counters.set(part.refPrefix, next);
      const ref = `${part.refPrefix}${next}`;
      components.push({
        ref,
        value: part.value,
        footprint: part.footprint,
        mpn: part.mpn,
        blockId: def.id,
      });

      for (const pin of part.pins) {
        const netName = isGlobalRail(pin.netRole)
          ? pin.netRole
          : `/BLK_${instance}_${pin.netRole}`;
        const nodes = netsByName.get(netName);
        const node: ComposedNode = {
          ref,
          pin: pin.pin,
          pinFunction: pin.pinFunction ?? null,
          pinType: pin.pinType,
        };
        if (nodes) nodes.push(node);
        else netsByName.set(netName, [node]);
      }
    }
  }

  // Explicit signal wiring: merge the two endpoints' nets. Endpoints are
  // composed refs ("U1.9"); unknown endpoints fail closed like unknown blocks.
  const endpointToNet = new Map<string, string>();
  for (const [netName, nodes] of netsByName) {
    for (const nd of nodes) endpointToNet.set(`${nd.ref}.${nd.pin}`, netName);
  }
  const endpoints = [...endpointToNet.keys()].sort();
  const wireErrors: ImportIssue[] = [];
  for (const wire of wires) {
    const fromNet = endpointToNet.get(wire.from);
    const toNet = endpointToNet.get(wire.to);
    if (!wire.from.includes('.') || !wire.to.includes('.')) {
      wireErrors.push(err('wire-endpoint-malformed', `Wire endpoints must look like "U1.9"; got "${wire.from}" -> "${wire.to}".`));
      continue;
    }
    if (wire.from === wire.to) {
      wireErrors.push(err('wire-self-loop', `Wire connects ${wire.from} to itself.`));
      continue;
    }
    if (fromNet === undefined || toNet === undefined) {
      wireErrors.push(err('wire-unknown-endpoint', `Wire ${wire.from} -> ${wire.to} references an unknown endpoint.`));
      continue;
    }
    if (fromNet === toNet) continue; // already the same net
    const fromRail = isGlobalRail(fromNet);
    const toRail = isGlobalRail(toNet);
    if (fromRail && toRail && fromNet !== toNet) {
      blockers.push(blk('rail-short', `Wire ${wire.from} -> ${wire.to} shorts rail ${fromNet} to rail ${toNet}.`));
    }
    const survivor = fromRail ? fromNet : toRail ? toNet : fromNet;
    const victim = survivor === fromNet ? toNet : fromNet;
    const victimNodes = netsByName.get(victim) ?? [];
    const survivorNodes = netsByName.get(survivor) ?? [];
    survivorNodes.push(...victimNodes);
    netsByName.set(survivor, survivorNodes);
    netsByName.delete(victim);
    for (const nd of victimNodes) endpointToNet.set(`${nd.ref}.${nd.pin}`, survivor);
  }
  if (wireErrors.length > 0) {
    return { ok: false, errors: wireErrors, blockers, netlistText: '', bom: [], components: [], endpoints };
  }

  // Rail validation from real pin types only (see header rule 4).
  for (const rail of CHECKED_RAILS) {
    const nodes = netsByName.get(rail) ?? [];
    const sources = nodes.filter((nd) => nd.pinType === 'power_out');
    const consumers = nodes.filter((nd) => nd.pinType !== 'power_out');
    if (consumers.length > 0 && sources.length === 0) {
      const sinks = consumers.map((nd) => `${nd.ref}.${nd.pin}`).join(', ');
      blockers.push(
        blk(
          `rail-not-driven:${rail}`,
          `Rail ${rail} is consumed by ${sinks} but no composed block sources it.`,
        ),
      );
    }
    if (sources.length > 1) {
      const drivers = sources.map((nd) => `${nd.ref}.${nd.pin}`).join(', ');
      blockers.push(
        blk(
          `duplicate-power-source:${rail}`,
          `Rail ${rail} has ${sources.length} power sources (${drivers}); exactly one may drive it.`,
        ),
      );
    }
  }

  components.sort((a, b) => compareRefs(a.ref, b.ref));

  const nets: ComposedNet[] = [...netsByName.entries()]
    .map(([name, nodes]) => ({
      // KiCad marks intentionally unwired pins as unconnected- nets;
      // the parser exempts exactly that prefix from single-node-net.
      name: nodes.length < 2 ? `unconnected-${name}` : name,
      nodes: [...nodes].sort(
        (a, b) => compareRefs(a.ref, b.ref) || a.pin.localeCompare(b.pin),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  blockers.sort((a, b) => a.code.localeCompare(b.code) || a.message.localeCompare(b.message));

  return {
    ok: errors.length === 0 && blockers.length === 0,
    errors,
    blockers,
    netlistText: renderNetlist(components, nets),
    bom: buildBom(components),
    components,
    endpoints,
  };
}
