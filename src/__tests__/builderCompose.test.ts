import { describe, it, expect } from 'vitest';
import { compose } from '../builder/compose';
import { compose as composeFromIndex, BLOCKS, findBlock } from '../builder/index';
import { parseKiCadNetlist } from '../import/netlist';
import { runErc } from '../checks/erc';

const SANE = ['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio', 'button-gpio'];

describe('builder catalog', () => {
  it('re-exports compose from the builder index', () => {
    expect(composeFromIndex).toBe(compose);
  });

  it('contains exactly the six specified blocks with unique ids', () => {
    expect(BLOCKS.map((b) => b.id).sort()).toEqual([
      'button-gpio',
      'esp32c3-core',
      'ldo-3v3',
      'led-gpio',
      'lipo-jst',
      'usb-c-5v-input',
    ]);
    expect(new Set(BLOCKS.map((b) => b.id)).size).toBe(BLOCKS.length);
  });

  it('esp32c3-core carries the real module MPN and the specified pins', () => {
    const esp = findBlock('esp32c3-core');
    expect(esp).toBeDefined();
    const espModule = esp!.parts.find((p) => p.refPrefix === 'U');
    expect(espModule?.value).toBe('ESP32-C3-WROOM-02');
    expect(espModule?.mpn).toBe('ESP32-C3-WROOM-02');
    expect(espModule?.pins.map((p) => p.pinFunction).sort()).toEqual([
      '3V3',
      'EN',
      'GND',
      'GPIO4',
      'GPIO5',
    ]);
  });

  it('usb-c block has 5.1k Rd resistors from both CC pins to GND', () => {
    const usb = findBlock('usb-c-5v-input')!;
    const ccResistors = usb.parts.filter((p) => p.value === '5.1k');
    expect(ccResistors).toHaveLength(2);
    for (const r of ccResistors) {
      expect(r.pins.map((p) => p.netRole)).toContain('GND');
    }
    expect(ccResistors.map((r) => r.pins[0].netRole).sort()).toEqual(['CC1', 'CC2']);
  });

  it('every part has a value and footprint; generic passives invent no MPN', () => {
    for (const block of BLOCKS) {
      for (const part of block.parts) {
        expect(part.value).not.toBe('');
        expect(part.footprint).not.toBe('');
        expect(part.pins.length).toBeGreaterThan(0);
        if (['R', 'C', 'D', 'SW'].includes(part.refPrefix)) {
          expect(part.mpn, `${block.id}/${part.value}`).toBeNull();
        }
      }
    }
  });
});

describe('compose: sane build (integration)', () => {
  const result = compose(SANE);

  it('composes cleanly: ok, no errors, no blockers', () => {
    expect(result.errors).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.netlistText).not.toBe('');
  });

  it('generated netlist parses cleanly via parseKiCadNetlist', () => {
    const parsed = parseKiCadNetlist(result.netlistText);
    expect(parsed.errors).toEqual([]);
    expect(parsed.blockers).toEqual([]);
    expect(parsed.ok).toBe(true);
    expect(parsed.components).toHaveLength(result.components.length);
  });

  it('parsed sane build passes runErc with no blockers', () => {
    const parsed = parseKiCadNetlist(result.netlistText);
    const erc = runErc(parsed);
    expect(erc.blockers).toEqual([]);
    expect(erc.ok).toBe(true);
  });

  it('merges the shared rails into single nets', () => {
    const parsed = parseKiCadNetlist(result.netlistText);
    const byName = new Map(parsed.nets.map((n) => [n.name, n]));
    expect(byName.get('5V')?.nodes.length).toBeGreaterThanOrEqual(3);
    expect(byName.get('3V3')?.nodes.length).toBeGreaterThanOrEqual(4);
    expect(byName.get('GND')?.nodes.length).toBeGreaterThanOrEqual(6);
    // Exactly one power_out on each driven rail.
    for (const rail of ['5V', '3V3']) {
      const outs = byName.get(rail)!.nodes.filter((n) => n.pinType === 'power_out');
      expect(outs, rail).toHaveLength(1);
    }
  });

  it('namespaces block-local nets as /BLK_<id>_<role>', () => {
    const parsed = parseKiCadNetlist(result.netlistText);
    const names = parsed.nets.map((n) => n.name);
    expect(names).toContain('/BLK_esp32c3-core_EN');
    expect(names).toContain('/BLK_button-gpio_GPIO5');
    expect(names).toContain('/BLK_led-gpio_LED_A');
    expect(names).toContain('/BLK_usb-c-5v-input_CC1');
  });

  it('round-trips the ESP32 MPN through the netlist property dialect', () => {
    const parsed = parseKiCadNetlist(result.netlistText);
    const esp = parsed.components.find((c) => c.value === 'ESP32-C3-WROOM-02');
    expect(esp?.mpn).toBe('ESP32-C3-WROOM-02');
    const ldo = parsed.components.find((c) => c.value === 'AMS1117-3.3');
    expect(ldo?.mpn).toBe('AMS1117-3.3');
    expect(ldo?.footprint).toContain('SOT-223');
  });
});

describe('compose: references and BOM', () => {
  it('assigns unique references, also with repeated blocks', () => {
    const result = compose([...SANE, 'led-gpio', 'led-gpio']);
    const refs = result.components.map((c) => c.ref);
    expect(new Set(refs).size).toBe(refs.length);
    const leds = result.components.filter((c) => c.blockId === 'led-gpio' && c.value === 'LED');
    expect(leds.map((c) => c.ref)).toEqual(['D1', 'D2', 'D3']);
    // Repeated instances must not short their local nets together.
    const parsed = parseKiCadNetlist(result.netlistText);
    expect(parsed.ok).toBe(true);
    const ledAnodes = parsed.nets.filter((n) => n.name.includes('LED_A'));
    expect(ledAnodes).toHaveLength(3);
    expect(new Set(ledAnodes.map((n) => n.name)).size).toBe(3);
  });

  it('groups BOM by value/footprint/mpn with raw grouped references', () => {
    const result = compose(SANE);
    const total = result.bom.reduce((sum, line) => sum + line.quantity, 0);
    expect(total).toBe(result.components.length);
    for (const line of result.bom) {
      expect(line.quantity).toBe(line.refdes.length);
      expect(line.rawReference).toBe(line.refdes.join(','));
    }
    const cc = result.bom.find((l) => l.value === '5.1k')!;
    expect(cc.quantity).toBe(2);
    expect(cc.mpn).toBeNull();
    const espLine = result.bom.find((l) => l.value === 'ESP32-C3-WROOM-02')!;
    expect(espLine.mpn).toBe('ESP32-C3-WROOM-02');
    expect(espLine.quantity).toBe(1);
    // 10k appears as ESP EN pull-up and button pull-up: one grouped line.
    expect(result.bom.find((l) => l.value === '10k')?.quantity).toBe(2);
  });
});

describe('compose: validation failures', () => {
  it('unknown block id is an error and fails closed (no netlist)', () => {
    const result = compose(['esp32c3-core', 'no-such-block']);
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toEqual(['unknown-block']);
    expect(result.errors[0].message).toContain('no-such-block');
    expect(result.netlistText).toBe('');
    expect(result.components).toEqual([]);
    expect(result.bom).toEqual([]);
  });

  it('empty selection is an error, not an empty valid design', () => {
    const result = compose([]);
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toEqual(['empty-build']);
  });

  it('missing LDO blocks with rail-not-driven:3V3 and ERC agrees', () => {
    const result = compose(['usb-c-5v-input', 'esp32c3-core', 'led-gpio', 'button-gpio']);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.blockers.map((b) => b.code)).toContain('rail-not-driven:3V3');
    // Netlist still emitted for inspection; real ERC must also refuse it.
    const erc = runErc(parseKiCadNetlist(result.netlistText));
    expect(erc.ok).toBe(false);
    expect(erc.blockers.map((b) => b.code)).toContain('power-not-driven');
  });

  it('missing USB input blocks with rail-not-driven:5V', () => {
    const result = compose(['ldo-3v3', 'esp32c3-core']);
    expect(result.ok).toBe(false);
    expect(result.blockers.map((b) => b.code)).toContain('rail-not-driven:5V');
    expect(result.blockers.map((b) => b.code)).not.toContain('rail-not-driven:3V3');
  });

  it('two 5V sources block as duplicate-power-source:5V', () => {
    const result = compose(['usb-c-5v-input', 'usb-c-5v-input', 'ldo-3v3']);
    expect(result.ok).toBe(false);
    expect(result.blockers.map((b) => b.code)).toContain('duplicate-power-source:5V');
  });

  it('two LDOs block as duplicate-power-source:3V3', () => {
    const result = compose(['usb-c-5v-input', 'ldo-3v3', 'ldo-3v3', 'esp32c3-core']);
    expect(result.blockers.map((b) => b.code)).toContain('duplicate-power-source:3V3');
  });

  it('lipo-jst alone parses ok: VBAT exposed as an unconnected- net', () => {
    const result = compose(['lipo-jst']);
    expect(result.ok).toBe(true);
    const parsed = parseKiCadNetlist(result.netlistText);
    expect(parsed.ok).toBe(true);
    expect(parsed.nets.map((n) => n.name)).toContain('unconnected-VBAT');
    expect(runErc(parsed).ok).toBe(true);
  });

  it('USB + LiPo together do not false-block on duplicate GND returns', () => {
    const result = compose(['usb-c-5v-input', 'lipo-jst']);
    expect(result.blockers.map((b) => b.code)).not.toContain('duplicate-power-source:GND');
    expect(result.ok).toBe(true);
  });
});

describe('signal wiring', () => {
  it('merges two local nets into one net containing both endpoints', () => {
    const base = compose(['esp32c3-core', 'led-gpio']);
    expect(base.endpoints).toContain('U1.9');
    const wired = compose(['esp32c3-core', 'led-gpio'], [{ from: 'U1.9', to: 'R2.1' }]);
    const parsed = parseKiCadNetlist(wired.netlistText);
    const joined = parsed.nets.find(
      (n) => n.nodes.some((nd) => nd.ref === 'U1' && nd.pin === '9') &&
        n.nodes.some((nd) => nd.ref === 'R2' && nd.pin === '1'),
    );
    expect(joined).toBeDefined();
    expect(joined?.name.startsWith('unconnected-')).toBe(false);
  });

  it('fails closed on unknown endpoints and blocks rail shorts', () => {
    const unknown = compose(['esp32c3-core'], [{ from: 'U1.9', to: 'U9.1' }]);
    expect(unknown.ok).toBe(false);
    expect(unknown.netlistText).toBe('');
    const short = compose(['esp32c3-core'], [{ from: 'U1.2', to: 'U1.1' }]);
    expect(short.blockers.map((b) => b.code)).toContain('rail-short');
    expect(short.ok).toBe(false);
  });
});
