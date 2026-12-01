import { describe, expect, it } from 'vitest';
import { parseKiCadNetlist } from '../import/netlist';
import { parseStl } from '../import/stl';

const NETLIST = `(export (version "E")
  (components
    (comp (ref R1) (value 10k) (footprint Resistor_SMD:R_0402)
      (property (name MPN) (value RC0402FR-0710KL)))
    (comp (ref U1) (value ESP32-C3) (footprint RF_Module:ESP32-C3))
    (comp (ref C1) (value 100n) (footprint Capacitor_SMD:C_0402)))
  (nets
    (net (code 1) (name /SIG)
      (node (ref R1) (pin 1) (pintype passive))
      (node (ref U1) (pin 5) (pinfunction GPIO5) (pintype bidirectional)))
    (net (code 2) (name GND)
      (node (ref C1) (pin 2)) (node (ref U1) (pin 1)))))
`;

describe('parseKiCadNetlist', () => {
  it('parses components, MPN property, and nets exactly', () => {
    const r = parseKiCadNetlist(NETLIST);
    expect(r.ok).toBe(true);
    expect(r.components.map((c) => c.ref)).toEqual(['C1', 'R1', 'U1']);
    expect(r.components.find((c) => c.ref === 'R1')?.mpn).toBe('RC0402FR-0710KL');
    expect(r.nets.find((n) => n.name === '/SIG')?.nodes).toEqual([
      { ref: 'R1', pin: '1', pinFunction: null, pinType: 'passive' },
      { ref: 'U1', pin: '5', pinFunction: 'GPIO5', pinType: 'bidirectional' },
    ]);
  });

  it('fails closed on unbalanced parens and unknown node refs', () => {
    expect(parseKiCadNetlist('(export (components').ok).toBe(false);
    const dangling = parseKiCadNetlist(NETLIST.replace('(ref C1)', '(ref X9)'));
    expect(dangling.ok).toBe(false);
    expect(dangling.blockers.some((b) => b.code === 'node-unknown-component')).toBe(true);
  });
});

describe('parseStl', () => {
  it('parses binary STL even with a solid header (size wins)', () => {
    const buf = new ArrayBuffer(84 + 50);
    const view = new DataView(buf);
    const head = new TextEncoder().encode('solid trap');
    new Uint8Array(buf).set(head, 0);
    view.setUint32(80, 1, true);
    const verts = [0, 0, 0, 10, 0, 0, 0, 20, 5];
    verts.forEach((v, i) => view.setFloat32(84 + 12 + i * 4, v, true));
    const r = parseStl(new Uint8Array(buf));
    expect(r.ok).toBe(true);
    expect(r.format).toBe('binary');
    expect(r.bounds?.size).toEqual([10, 20, 5]);
    expect(r.unit).toBe('file-units');
  });

  it('parses ASCII STL and rejects truncated files', () => {
    const ascii = `solid tri\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 3 0 0\n   vertex 0 4 0\n  endloop\n endfacet\nendsolid tri`;
    const r = parseStl(new TextEncoder().encode(ascii));
    expect(r.ok).toBe(true);
    expect(r.format).toBe('ascii');
    expect(r.triangleCount).toBe(1);
    expect(parseStl(new TextEncoder().encode('solid x\n vertex 0 0 0')).ok).toBe(false);
    expect(parseStl(new Uint8Array([1, 2, 3])).ok).toBe(false);
  });
});
