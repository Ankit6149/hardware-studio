import { describe, it, expect } from 'vitest';
import { runErc } from '../checks/erc';
import { runErc as fromIndex } from '../checks/index';
import { parseKiCadNetlist } from '../import/netlist';
import type { NetlistNet, NetlistResult } from '../import/netlist';

// --- builders ---------------------------------------------------------------

function node(ref: string, pin: string, pinType: string | null, pinFunction: string | null = null) {
  return { ref, pin, pinFunction, pinType };
}

function netlist(nets: NetlistNet[], ok = true): NetlistResult {
  return { ok, errors: [], blockers: [], components: [], nets };
}

const blockerCodes = (r: ReturnType<typeof runErc>) => r.blockers.map((b) => b.code);
const warningCodes = (r: ReturnType<typeof runErc>) => r.warnings.map((w) => w.code);

// --- clean / re-export --------------------------------------------------------

describe('runErc', () => {
  it('re-exports the same function from checks index', () => {
    expect(fromIndex).toBe(runErc);
  });

  it('clean netlist passes: driven power, output->input, bidirectional bus', () => {
    const r = runErc(
      netlist([
        { name: '+3V3', nodes: [node('U1', '3', 'power_out'), node('U2', '1', 'power_in'), node('C1', '1', 'passive')] },
        { name: 'UART_TX', nodes: [node('U2', '5', 'output'), node('U3', '2', 'input')] },
        { name: 'SDA', nodes: [node('U2', '6', 'bidirectional'), node('U3', '4', 'bidirectional'), node('R1', '1', 'passive')] },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('empty but valid netlist yields no findings (rules only, no invented blockers)', () => {
    const r = runErc(netlist([]));
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
});

// --- (1) power-not-driven -------------------------------------------------------

describe('power-not-driven', () => {
  it('power_in with no power_out is a blocker naming the net', () => {
    const r = runErc(
      netlist([{ name: '+3V3', nodes: [node('U1', '1', 'power_in'), node('U2', '1', 'power_in')] }]),
    );
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['power-not-driven']);
    expect(r.blockers[0].net).toBe('+3V3');
    expect(r.blockers[0].message).toContain('U1.1');
    expect(r.warnings).toEqual([]);
  });

  it('a power_out pin satisfies power_in pins', () => {
    const r = runErc(
      netlist([{ name: '+3V3', nodes: [node('U1', '1', 'power_in'), node('J1', '1', 'power_out')] }]),
    );
    expect(r.ok).toBe(true);
    expect(blockerCodes(r)).toEqual([]);
  });

  it('a plain output pin does NOT satisfy a power_in pin', () => {
    const r = runErc(
      netlist([{ name: '+3V3', nodes: [node('U1', '1', 'power_in'), node('U2', '7', 'output')] }]),
    );
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['power-not-driven']);
  });

  it('unconnected-* nets are excluded (case-insensitive, like the parser)', () => {
    const r = runErc(
      netlist([
        { name: 'unconnected-(U1-Pad9)', nodes: [node('U1', '9', 'power_in'), node('U1', '10', 'power_in')] },
        { name: 'Unconnected-(U2-Pad1)', nodes: [node('U2', '1', 'power_in'), node('U2', '2', 'power_in')] },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(blockerCodes(r)).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('pintype matching is normalized (case / surrounding whitespace)', () => {
    const r = runErc(
      netlist([{ name: 'VCC', nodes: [node('U1', '1', ' Power_In '), node('U2', '1', 'passive')] }]),
    );
    expect(blockerCodes(r)).toEqual(['power-not-driven']);
  });
});

// --- (2) output-contention ------------------------------------------------------

describe('output-contention', () => {
  it('two or more output pins on one net is a blocker', () => {
    const r = runErc(
      netlist([{ name: 'CLK', nodes: [node('U1', '2', 'output'), node('U2', '3', 'output'), node('U3', '1', 'input')] }]),
    );
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['output-contention']);
    expect(r.blockers[0].net).toBe('CLK');
    expect(r.blockers[0].message).toContain('U1.2');
    expect(r.blockers[0].message).toContain('U2.3');
  });

  it('one output plus bidirectional/tri_state pins does not contend', () => {
    const r = runErc(
      netlist([
        { name: 'BUS', nodes: [node('U1', '2', 'output'), node('U2', '3', 'bidirectional'), node('U3', '1', 'tri_state')] },
        { name: 'BUS2', nodes: [node('U1', '4', 'bidirectional'), node('U2', '5', 'bidirectional')] },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(blockerCodes(r)).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
});

// --- (3) single-pin-net ----------------------------------------------------------

describe('single-pin-net', () => {
  it('a lone non-no_connect pin warns (but does not block)', () => {
    const r = runErc(netlist([{ name: 'TP1', nodes: [node('U1', '8', 'output')] }]));
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
    expect(warningCodes(r)).toEqual(['single-pin-net']);
    expect(r.warnings[0].net).toBe('TP1');
    expect(r.warnings[0].ref).toBe('U1');
  });

  it('a lone no_connect pin is deliberate: no warning', () => {
    const r = runErc(netlist([{ name: 'NC1', nodes: [node('U1', '8', 'no_connect')] }]));
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('two-pin nets never warn as single-pin', () => {
    const r = runErc(
      netlist([{ name: 'SIG', nodes: [node('U1', '8', 'output'), node('U2', '1', 'input')] }]),
    );
    expect(r.warnings).toEqual([]);
  });
});

// --- (4) input-not-driven --------------------------------------------------------

describe('input-not-driven', () => {
  it('an all-input net is a blocker', () => {
    const r = runErc(
      netlist([{ name: 'EN', nodes: [node('U1', '4', 'input'), node('U2', '2', 'input')] }]),
    );
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['input-not-driven']);
    expect(r.blockers[0].net).toBe('EN');
  });

  it('a single input pin is both input-not-driven and single-pin', () => {
    const r = runErc(netlist([{ name: 'EN', nodes: [node('U1', '4', 'input')] }]));
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['input-not-driven']);
    expect(warningCodes(r)).toEqual(['single-pin-net']);
  });

  it('any driver on the net (output / bidirectional / power_out) clears it', () => {
    for (const driver of ['output', 'bidirectional', 'power_out']) {
      const r = runErc(
        netlist([{ name: 'EN', nodes: [node('U1', '4', 'input'), node('U2', '2', driver)] }]),
      );
      expect(blockerCodes(r), driver).toEqual([]);
      expect(r.ok).toBe(true);
    }
  });

  it('input plus passive is not all-input, so it does not fire', () => {
    const r = runErc(
      netlist([{ name: 'EN', nodes: [node('U1', '4', 'input'), node('R1', '1', 'passive')] }]),
    );
    expect(r.ok).toBe(true);
    expect(blockerCodes(r)).toEqual([]);
  });
});

// --- pintype-unknown --------------------------------------------------------------

describe('pintype-unknown', () => {
  it('all-null pintypes warn, never claim a pass, but do not block alone', () => {
    const r = runErc(
      netlist([{ name: 'MYSTERY', nodes: [node('U1', '1', null), node('U2', '1', null)] }]),
    );
    expect(r.ok).toBe(true); // does not block alone
    expect(r.blockers).toEqual([]);
    expect(warningCodes(r)).toEqual(['pintype-unknown']);
    expect(r.warnings[0].net).toBe('MYSTERY');
  });

  it('partial pintype data is not pintype-unknown', () => {
    const r = runErc(
      netlist([{ name: 'SIG', nodes: [node('U1', '1', null), node('U2', '1', 'output'), node('U3', '1', 'input')] }]),
    );
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it('a lone pin with unknown pintype warns pintype-unknown and single-pin-net', () => {
    const r = runErc(netlist([{ name: 'X1', nodes: [node('U1', '1', null)] }]));
    expect(r.ok).toBe(true);
    expect(r.blockers).toEqual([]);
    expect(warningCodes(r)).toEqual(['pintype-unknown', 'single-pin-net']);
  });

  it('empty-string pintypes count as missing data', () => {
    const r = runErc(
      netlist([{ name: 'MYSTERY', nodes: [node('U1', '1', ''), node('U2', '1', '  ')] }]),
    );
    expect(warningCodes(r)).toEqual(['pintype-unknown']);
    expect(r.blockers).toEqual([]);
  });
});

// --- netlist-invalid ---------------------------------------------------------------

describe('netlist-invalid', () => {
  it('ok:false netlist is never ERC-passed, even with clean-looking nets', () => {
    const bad: NetlistResult = {
      ok: false,
      errors: [{ severity: 'error', code: 'parse-error', message: 'Unbalanced parentheses in netlist' }],
      blockers: [],
      components: [],
      nets: [{ name: '+3V3', nodes: [node('U1', '1', 'power_out'), node('U2', '1', 'power_in')] }],
    };
    const r = runErc(bad);
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['netlist-invalid']);
    expect(r.blockers[0].message).toContain('parse-error');
    expect(r.blockers[0].message).toContain('Unbalanced parentheses');
    expect(r.warnings).toEqual([]);
  });

  it('upstream parser blockers propagate into the netlist-invalid message', () => {
    const bad: NetlistResult = {
      ok: false,
      errors: [],
      blockers: [{ severity: 'blocker', code: 'single-node-net', message: 'Net FOO has fewer than 2 nodes' }],
      components: [],
      nets: [],
    };
    const r = runErc(bad);
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['netlist-invalid']);
    expect(r.blockers[0].message).toContain('single-node-net');
  });

  it('ok:false with no recorded errors/blockers still blocks as netlist-invalid', () => {
    const r = runErc(netlist([], false));
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['netlist-invalid']);
    expect(r.warnings).toEqual([]);
  });
});

// --- names never imply pintypes ------------------------------------------------------

describe('rules use real pintypes only, never names', () => {
  it('a net named VCC with input-only pins is still not driven', () => {
    const r = runErc(
      netlist([
        {
          name: 'VCC',
          nodes: [node('U1', '1', 'input', 'VCC'), node('U2', '1', 'input', 'VDD')],
        },
      ]),
    );
    expect(blockerCodes(r)).toEqual(['input-not-driven']);
  });

  it('a power-sounding net name does not invent power pins', () => {
    const r = runErc(
      netlist([
        { name: '+5V', nodes: [node('R1', '1', 'passive', 'VCC'), node('R2', '1', 'passive', 'PWR')] },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(blockerCodes(r)).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('an output-sounding name does not invent output contention', () => {
    const r = runErc(
      netlist([
        {
          name: 'TX_OUTPUT_DRV',
          nodes: [node('U1', '1', 'output', 'TX_OUT'), node('U2', '1', 'input', 'RXD')],
        },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(blockerCodes(r)).toEqual([]);
  });
});

// --- deterministic ordering -----------------------------------------------------------

describe('deterministic sort', () => {
  const nets: NetlistNet[] = [
    { name: 'ZB', nodes: [node('U1', '1', 'input'), node('U2', '1', 'input')] },
    { name: 'AB', nodes: [node('U1', '2', 'input'), node('U2', '2', 'input')] },
    { name: 'ZPWR', nodes: [node('U1', '3', 'power_in'), node('U2', '3', 'passive')] },
    { name: 'CLK', nodes: [node('U1', '4', 'output'), node('U2', '4', 'output')] },
    { name: 'ZZ', nodes: [node('U9', '1', 'passive')] },
    { name: 'AA', nodes: [node('U8', '1', null), node('U7', '1', null)] },
  ];

  it('blockers and warnings are sorted by code, then net', () => {
    const r = runErc(netlist(nets));
    expect(r.blockers.map((b) => `${b.code}:${b.net}`)).toEqual([
      'input-not-driven:AB',
      'input-not-driven:ZB',
      'output-contention:CLK',
      'power-not-driven:ZPWR',
    ]);
    expect(r.warnings.map((w) => `${w.code}:${w.net}`)).toEqual([
      'pintype-unknown:AA',
      'single-pin-net:ZZ',
    ]);
    expect(r.ok).toBe(false);
  });

  it('reversing net order produces identical output', () => {
    const forward = runErc(netlist(nets));
    const reversed = runErc(netlist([...nets].reverse()));
    expect(reversed).toEqual(forward);
  });
});

// --- via the real parser ----------------------------------------------------------------

describe('runErc over parseKiCadNetlist output', () => {
  const FIXTURE = [
    '(export (version "E")',
    '  (components',
    '    (comp (ref "U1") (value "LM1117") (footprint "Package_TO_SOT_SMD:SOT-223-3_TabPin2"))',
    '    (comp (ref "U2") (value "ESP32-S3") (footprint "Package_DFN_QFN:QFN-56"))',
    '    (comp (ref "U3") (value "CH340") (footprint "Package_SO:SOP-16")))',
    '  (nets',
    '    (net (code "1") (name "+3V3")',
    '      (node (ref "U2") (pin "1") (pinfunction "VDD") (pintype "power_in"))',
    '      (node (ref "U3") (pin "16") (pinfunction "VCC") (pintype "power_in")))',
    '    (net (code "2") (name "UART_TX")',
    '      (node (ref "U2") (pin "43") (pinfunction "TXD0") (pintype "output"))',
    '      (node (ref "U3") (pin "3") (pinfunction "RXD") (pintype "input")))))',
  ].join('\n');

  it('parser-clean netlist with undriven power rail fails ERC on the real pintypes', () => {
    const parsed = parseKiCadNetlist(FIXTURE);
    expect(parsed.ok).toBe(true);
    const r = runErc(parsed);
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['power-not-driven']);
    expect(r.blockers[0].net).toBe('+3V3');
    expect(r.warnings).toEqual([]);
  });

  it('garbage input parses to ok:false and ERC reports netlist-invalid', () => {
    const parsed = parseKiCadNetlist('this is not a netlist');
    expect(parsed.ok).toBe(false);
    const r = runErc(parsed);
    expect(r.ok).toBe(false);
    expect(blockerCodes(r)).toEqual(['netlist-invalid']);
    expect(r.warnings).toEqual([]);
  });
});
