import { describe, it, expect } from 'vitest';
import { compose } from '../builder/compose';
import type { ComposeResult } from '../builder/compose';
import { generateFirmwareProject } from '../builder/firmware';
import { generateFirmwareProject as fromIndex } from '../builder/index';

const SANE = ['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio', 'button-gpio'];

/** Two-pass: learn the composed refs, then recompose with explicit wires. */
function saneWired(): ComposeResult {
  const base = compose(SANE);
  expect(base.ok).toBe(true);
  const esp = base.components.find((c) => c.value === 'ESP32-C3-WROOM-02')!;
  const ledResistor = base.components.find((c) => c.blockId === 'led-gpio' && c.value === '330')!;
  const button = base.components.find((c) => c.blockId === 'button-gpio' && c.value === 'SW_Push')!;
  // ESP pin 9 = GPIO4, pin 10 = GPIO5; LED resistor pin 1 and button pin 1
  // are their blocks' GPIO terminals.
  const wired = compose(SANE, [
    { from: `${esp.ref}.9`, to: `${ledResistor.ref}.1` },
    { from: `${esp.ref}.10`, to: `${button.ref}.1` },
  ]);
  expect(wired.ok).toBe(true);
  return wired;
}

describe('generateFirmwareProject: sane wired build', () => {
  const result = generateFirmwareProject(saneWired());

  it('is re-exported from the builder index', () => {
    expect(fromIndex).toBe(generateFirmwareProject);
  });

  it('generates the three project files with no blockers', () => {
    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(Object.keys(result.files).sort()).toEqual([
      'README.md',
      'platformio.ini',
      'src/main.cpp',
    ]);
  });

  it('platformio.ini has the exact ESP32-C3 board line', () => {
    const ini = result.files['platformio.ini'];
    expect(ini.split('\n')).toContain('[env:esp32-c3-devkitm-1]');
    expect(ini.split('\n')).toContain('board = esp32-c3-devkitm-1');
    expect(ini).toContain('platform = espressif32');
    expect(ini).toContain('framework = arduino');
    expect(ini).toContain('monitor_speed = 115200');
  });

  it('main.cpp defines the wired LED and button GPIOs with pin modes', () => {
    const cpp = result.files['src/main.cpp'];
    expect(cpp).toContain('#define LED_PIN 4');
    expect(cpp).toContain('pinMode(LED_PIN, OUTPUT)');
    expect(cpp).toContain('#define BUTTON_PIN 5');
    expect(cpp).toContain('pinMode(BUTTON_PIN, INPUT_PULLUP)');
    expect(cpp).toContain('Serial.begin(115200)');
    expect(cpp).toContain('TODO(user)');
    expect(cpp).toContain('GENERATED SKELETON - review before flashing');
    expect(cpp).not.toContain('production-ready');
  });

  it('README lists blocks and a wiring table from the nets', () => {
    const readme = result.files['README.md'];
    expect(readme).toContain('esp32c3-core');
    expect(readme).toContain('LED_PIN');
    expect(readme).toContain('| GPIO |');
  });
});

describe('generateFirmwareProject: fail-closed', () => {
  it('refuses a composed design with no MCU block', () => {
    const noMcu = compose(['usb-c-5v-input', 'ldo-3v3']);
    expect(noMcu.ok).toBe(true);
    const result = generateFirmwareProject(noMcu);
    expect(result.ok).toBe(false);
    expect(result.files).toEqual({});
    expect(result.blockers).toContain('no supported MCU block');
  });

  it('refuses a blocked compose and carries its blockers', () => {
    const blocked = compose(['usb-c-5v-input', 'esp32c3-core']);
    expect(blocked.ok).toBe(false);
    expect(blocked.blockers.map((b) => b.code)).toContain('rail-not-driven:3V3');
    const result = generateFirmwareProject(blocked);
    expect(result.ok).toBe(false);
    expect(result.files).toEqual({});
    expect(result.blockers.join('\n')).toContain('rail-not-driven:3V3');
  });

  it('refuses an error-level compose with an empty netlist', () => {
    const failed = compose(['esp32c3-core', 'no-such-block']);
    expect(failed.netlistText).toBe('');
    const result = generateFirmwareProject(failed);
    expect(result.ok).toBe(false);
    expect(result.files).toEqual({});
    expect(result.blockers.join('\n')).toContain('unknown-block');
  });

  it('emits no GPIO defines for unwired (unconnected) ESP pins', () => {
    const result = generateFirmwareProject(compose(SANE));
    expect(result.ok).toBe(true);
    expect(result.files['src/main.cpp']).not.toContain('#define LED_PIN');
    expect(result.files['src/main.cpp']).not.toContain('#define BUTTON_PIN');
  });
});
