import { describe, expect, it } from 'vitest';
import { applyOperation, EMPTY_DESIGN } from '../ops/designOps';
import { compose } from '../builder/compose';
import { parseKiCadNetlist } from '../import/netlist';

const withBlocks = applyOperation(EMPTY_DESIGN, {
  type: 'design.loadTemplate',
  blockIds: ['esp32c3-core', 'led-gpio'],
  wires: [],
});

describe('design operations', () => {
  it('loads a template only with known blocks and endpoints', () => {
    expect(withBlocks.ok).toBe(true);
    const badBlock = applyOperation(EMPTY_DESIGN, {
      type: 'design.loadTemplate', blockIds: ['nope'], wires: [],
    });
    expect(badBlock.ok).toBe(false);
    expect(badBlock.state).toBe(EMPTY_DESIGN);
    const badWire = applyOperation(EMPTY_DESIGN, {
      type: 'design.loadTemplate',
      blockIds: ['esp32c3-core'],
      wires: [{ from: 'U1.9', to: 'U9.1' }],
    });
    expect(badWire.ok).toBe(false);
    expect(badWire.blockers[0].code).toBe('unknown-endpoint');
  });

  it('connects real endpoints and refuses duplicates, self-wires, unknowns', () => {
    const wired = applyOperation(withBlocks.state, { type: 'design.connect', from: 'U1.9', to: 'R2.1' });
    expect(wired.ok).toBe(true);
    // The composed design must actually carry the merged net (two blocks
    // alone still lack power rails, so compose.ok is not asserted here).
    const composed = compose(wired.state.blockIds, wired.state.wires);
    const parsed = parseKiCadNetlist(composed.netlistText);
    const joined = parsed.nets.find(
      (n) => n.nodes.some((nd) => nd.ref === 'U1' && nd.pin === '9')
        && n.nodes.some((nd) => nd.ref === 'R2' && nd.pin === '1'),
    );
    expect(joined).toBeDefined();
    expect(applyOperation(wired.state, { type: 'design.connect', from: 'R2.1', to: 'U1.9' }).blockers[0].code).toBe('duplicate-wire');
    expect(applyOperation(wired.state, { type: 'design.connect', from: 'U1.9', to: 'U1.9' }).blockers[0].code).toBe('self-wire');
    expect(applyOperation(wired.state, { type: 'design.connect', from: 'U1.9', to: 'Z9.9' }).blockers[0].code).toBe('unknown-endpoint');
    const unwired = applyOperation(wired.state, { type: 'design.disconnect', from: 'U1.9', to: 'R2.1' });
    expect(unwired.ok).toBe(true);
    expect(unwired.state.wires).toHaveLength(0);
    expect(applyOperation(unwired.state, { type: 'design.disconnect', from: 'U1.9', to: 'R2.1' }).ok).toBe(false);
  });

  it('add/remove block maintains wires only to surviving endpoints', () => {
    const wired = applyOperation(withBlocks.state, { type: 'design.connect', from: 'U1.9', to: 'R2.1' }).state;
    const removed = applyOperation(wired, { type: 'design.removeBlock', blockId: 'led-gpio' });
    expect(removed.ok).toBe(true);
    expect(removed.state.wires).toHaveLength(0);
    expect(applyOperation(removed.state, { type: 'design.addBlock', blockId: 'esp32c3-core' }).blockers[0].code).toBe('duplicate-block');
    expect(applyOperation(removed.state, { type: 'design.addBlock', blockId: 'nope' }).blockers[0].code).toBe('unknown-block');
    expect(applyOperation(removed.state, { type: 'design.removeBlock', blockId: 'led-gpio' }).ok).toBe(false);
  });

  it('panel changes fail closed on invalid geometry', () => {
    expect(applyOperation(EMPTY_DESIGN, { type: 'design.setPanel', panel: { widthMm: 80 } }).ok).toBe(true);
    expect(applyOperation(EMPTY_DESIGN, { type: 'design.setPanel', panel: { widthMm: 0 } }).ok).toBe(false);
    expect(applyOperation(EMPTY_DESIGN, { type: 'design.setPanel', panel: { heightMm: Number.NaN } }).ok).toBe(false);
    expect(applyOperation(EMPTY_DESIGN, { type: 'design.setPanel', panel: { cornerRadiusMm: -1 } }).ok).toBe(false);
  });

  it('failed operations never mutate the input state', () => {
    const before = withBlocks.state;
    const snapshot = JSON.stringify(before);
    applyOperation(before, { type: 'design.connect', from: 'A.1', to: 'B.2' });
    applyOperation(before, { type: 'design.addBlock', blockId: 'nope' });
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});
