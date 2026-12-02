import { describe, expect, it } from 'vitest';
import { canvasSize, groupEndpoints, pinByEndpoint } from '../components/studio/wiringLayout';
import { compose } from '../builder/compose';

describe('wiring layout', () => {
  it('groups composed endpoints by ref with stable numeric ordering', () => {
    const endpoints = compose(['esp32c3-core', 'led-gpio']).endpoints;
    const columns = groupEndpoints(endpoints);
    const refs = columns.map((c) => c.ref);
    expect(refs).toContain('U1');
    expect(refs).toContain('R2');
    const u1 = columns.find((c) => c.ref === 'U1');
    expect(u1?.pins.map((p) => p.endpoint)).toContain('U1.9');
    // Numeric pin order: .2 before .10 when both exist.
    const pinNums = (u1?.pins ?? []).map((p) => p.pin);
    const numeric = pinNums.filter((p) => /^\d+$/.test(p)).map(Number);
    expect(numeric).toEqual([...numeric].sort((a, b) => a - b));
  });

  it('assigns unique coordinates and a size that contains every pin', () => {
    const columns = groupEndpoints(['U1.1', 'U1.2', 'R1.1', 'R1.2', 'J1.1']);
    const size = canvasSize(columns);
    const pins = pinByEndpoint(columns);
    expect(pins.size).toBe(5);
    for (const pin of pins.values()) {
      expect(pin.x).toBeLessThan(size.width);
      expect(pin.y).toBeLessThan(size.height);
    }
    const coords = new Set([...pins.values()].map((p) => `${p.x},${p.y}`));
    expect(coords.size).toBe(5);
  });

  it('ignores malformed endpoints instead of inventing refs', () => {
    const columns = groupEndpoints(['nodot', '.5', 'U1.3']);
    expect(columns).toHaveLength(1);
    expect(columns[0].ref).toBe('U1');
    expect(groupEndpoints([])).toEqual([]);
    expect(canvasSize([]).height).toBeGreaterThan(0);
  });
});
