import { describe, expect, it } from 'vitest';
import { compose } from '../builder/compose';
import { generateBoardDraft } from '../builder/boardWriter';
import { parseKiCadBoard } from '../import/kicadBoard';

const composed = compose(['usb-c-5v-input', 'ldo-3v3', 'esp32c3-core', 'led-gpio', 'button-gpio']);

describe('board placement draft writer', () => {
  it('places every composed component deterministically inside the outline', () => {
    const a = generateBoardDraft(composed.components, { widthMm: 70, heightMm: 50 });
    const b = generateBoardDraft(composed.components, { widthMm: 70, heightMm: 50 });
    expect(a.ok).toBe(true);
    expect(a.boardText).toBe(b.boardText);
    expect(a.placements).toHaveLength(composed.components.length);
    for (const p of a.placements) {
      expect(p.xMm).toBeGreaterThan(0);
      expect(p.xMm).toBeLessThan(70);
      expect(p.yMm).toBeGreaterThan(0);
      expect(p.yMm).toBeLessThan(50);
    }
    const coords = new Set(a.placements.map((p) => `${p.xMm},${p.yMm}`));
    expect(coords.size).toBe(a.placements.length);
  });

  it('survives parse-back by the production KiCad board parser', () => {
    const draft = generateBoardDraft(composed.components, { widthMm: 70, heightMm: 50 });
    const parsed = parseKiCadBoard(draft.boardText);
    expect(parsed.ok).toBe(true);
    expect(parsed.outlineMm?.width).toBe(70);
    expect(parsed.outlineMm?.height).toBe(50);
    expect(parsed.footprints).toHaveLength(composed.components.length);
    const byRef = new Map(parsed.footprints.map((f) => [f.ref, f]));
    for (const p of draft.placements) {
      const back = byRef.get(p.ref);
      expect(back, p.ref).toBeDefined();
      expect(back?.x).toBeCloseTo(p.xMm, 3);
      expect(back?.y).toBeCloseTo(p.yMm, 3);
      expect(back?.value).toBe(p.value);
      expect(back?.footprint).toBe(p.footprint);
    }
  });

  it('labels itself unrouted and refuses empty or too-small boards', () => {
    expect(generateBoardDraft([], { widthMm: 70, heightMm: 50 }).ok).toBe(false);
    const tiny = generateBoardDraft(composed.components, { widthMm: 20, heightMm: 15 });
    expect(tiny.ok).toBe(false);
    expect(tiny.boardText).toBe('');
    expect(generateBoardDraft(composed.components, { widthMm: Number.NaN, heightMm: 50 }).ok).toBe(false);
    const draft = generateBoardDraft(composed.components, { widthMm: 70, heightMm: 50 });
    expect(draft.boardText).toContain('UNROUTED');
    expect(draft.boardText).not.toContain('(segment');
  });
});
