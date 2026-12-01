import type { NetlistNet, NetlistResult } from '../import/netlist';

export interface ErcIssue {
  code: string;
  message: string;
  net?: string;
  ref?: string;
}

export interface ErcResult {
  ok: boolean;
  blockers: ErcIssue[];
  warnings: ErcIssue[];
}

/** Normalized pintype, or null when the netlist carries none for the pin. */
function pinTypeOf(net: NetlistNet, index: number): string | null {
  const raw = net.nodes[index]?.pinType;
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  return normalized === '' ? null : normalized;
}

function pinLabel(ref: string, pin: string): string {
  return pin === '' ? ref : `${ref}.${pin}`;
}

function compareIssues(a: ErcIssue, b: ErcIssue): number {
  return (
    a.code.localeCompare(b.code) ||
    (a.net ?? '').localeCompare(b.net ?? '') ||
    (a.ref ?? '').localeCompare(b.ref ?? '') ||
    a.message.localeCompare(b.message)
  );
}

/**
 * Electrical-rules check over a parsed netlist.
 *
 * Every rule is decided from the real `pintype` of each node only.
 * Net names, pin functions, values, and footprints never imply a pintype,
 * so a net called `VCC` with no `power_out` pin is still not driven.
 *
 * `ok` means "no blockers". A net whose pins all lack pintype data gets a
 * `pintype-unknown` warning: it was not actually checked, so the warning
 * is not a pass claim for that net — but it does not block on its own.
 */
export function runErc(netlist: NetlistResult): ErcResult {
  // Never ERC-pass a bad parse. Propagate the upstream failure verbatim
  // in the message so the caller can see why the netlist was invalid.
  if (!netlist || netlist.ok !== true) {
    const upstream = [
      ...(Array.isArray(netlist?.errors) ? netlist.errors : []),
      ...(Array.isArray(netlist?.blockers) ? netlist.blockers : []),
    ];
    const detail =
      upstream.length > 0
        ? upstream.map((issue) => `${issue.code}: ${issue.message}`).join('; ')
        : 'netlist did not parse cleanly';
    return {
      ok: false,
      blockers: [
        {
          code: 'netlist-invalid',
          message: `ERC not run: netlist is invalid (${detail}).`,
        },
      ],
      warnings: [],
    };
  }

  const blockers: ErcIssue[] = [];
  const warnings: ErcIssue[] = [];
  const nets = Array.isArray(netlist.nets) ? netlist.nets : [];

  for (const net of nets) {
    const nodes = Array.isArray(net?.nodes) ? net.nodes : [];
    const types = nodes.map((_, i) => pinTypeOf(net, i));

    // No pintype data at all on this net: it cannot be checked. Warn and
    // move on — inventing types from names here would be a false verdict.
    if (nodes.length > 0 && types.every((t) => t === null)) {
      warnings.push({
        code: 'pintype-unknown',
        message: `Net ${net.name} has no pintype data on any pin; ERC could not check it.`,
        net: net.name,
      });
      // The single-pin shape is structural and still known even without
      // pintypes (the exemption for `no_connect` cannot be claimed here).
      if (nodes.length === 1) {
        warnings.push({
          code: 'single-pin-net',
          message: `Net ${net.name} has a single pin (${pinLabel(nodes[0].ref, nodes[0].pin)}).`,
          net: net.name,
          ref: nodes[0].ref,
        });
      }
      continue;
    }

    const count = (type: string) => types.filter((t) => t === type).length;

    // (1) Power inputs with nothing feeding them. KiCad marks genuinely
    // unconnected pads as `unconnected-…` nets; those are intentional.
    if (
      count('power_in') >= 1 &&
      count('power_out') === 0 &&
      !net.name.toLowerCase().startsWith('unconnected-')
    ) {
      const sinks = nodes
        .filter((_, i) => types[i] === 'power_in')
        .map((n) => pinLabel(n.ref, n.pin))
        .join(', ');
      blockers.push({
        code: 'power-not-driven',
        message: `Net ${net.name} feeds power_in pin(s) ${sinks} but has no power_out pin.`,
        net: net.name,
      });
    }

    // (2) Two or more hard outputs shorted together. Only the exact
    // `output` pintype contends; `bidirectional`/`tri_state` do not.
    if (count('output') >= 2) {
      const drivers = nodes
        .filter((_, i) => types[i] === 'output')
        .map((n) => pinLabel(n.ref, n.pin))
        .join(', ');
      blockers.push({
        code: 'output-contention',
        message: `Net ${net.name} ties ${count('output')} output pins together (${drivers}).`,
        net: net.name,
      });
    }

    // (4) Every pin is an input. Anything else on the net — output,
    // bidirectional, power_out, tri_state, passive, … — means it is not
    // an input-only net, so this rule does not fire.
    if (nodes.length > 0 && types.every((t) => t === 'input')) {
      blockers.push({
        code: 'input-not-driven',
        message: `Net ${net.name} connects only input pins; nothing drives it.`,
        net: net.name,
      });
    }

    // (3) A lone pin usually means a forgotten connection. A pin the
    // designer marked `no_connect` is the one deliberate exception.
    if (nodes.length === 1 && types[0] !== 'no_connect') {
      warnings.push({
        code: 'single-pin-net',
        message: `Net ${net.name} has a single pin (${pinLabel(nodes[0].ref, nodes[0].pin)}).`,
        net: net.name,
        ref: nodes[0].ref,
      });
    }
  }

  blockers.sort(compareIssues);
  warnings.sort(compareIssues);
  return { ok: blockers.length === 0, blockers, warnings };
}
