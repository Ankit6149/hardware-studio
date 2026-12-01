import { describe, expect, it } from 'vitest';
import { checkBoardEnclosureFit } from '../checks/fit';
import type { BoardEnclosureFitInput } from '../checks/fit';

/** Board 100x80x1.6, top 5, bottom 2; inner exactly board+2*1 clearance and exact depth stack. */
function exactFitInput(): BoardEnclosureFitInput {
  return {
    board: {
      widthMm: 100,
      heightMm: 80,
      thicknessMm: 1.6,
      maxComponentHeightTopMm: 5,
      maxComponentHeightBottomMm: 2,
    },
    // Depth = bottomGap 3 + bottom 2 + thickness 1.6 + top 5 + clearance 1 = 12.6
    enclosureInner: { widthMm: 102, heightMm: 82, depthMm: 12.6 },
    clearanceMm: 1,
    boardOffsetMm: { xMm: 1, yMm: 1, bottomGapMm: 3 },
  };
}

describe('checkBoardEnclosureFit', () => {
  it('passes when the board fits exactly, with zero margins beyond clearance', () => {
    const result = checkBoardEnclosureFit(exactFitInput());

    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(result.margins).toEqual({ xMm: 0, yMm: 0, topMm: 0, bottomMm: 3 });
  });

  it('blocks a 0.1mm width deficit and reports the deficit number', () => {
    const input = exactFitInput();
    input.enclosureInner = { ...input.enclosureInner, widthMm: 101.9 };

    const result = checkBoardEnclosureFit(input);

    expect(result.ok).toBe(false);
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0].code).toBe('width-deficit');
    expect(result.blockers[0].message).toContain('0.1');
    expect(result.margins.xMm).toBeCloseTo(-0.1, 6);
  });

  it('blocks a vertical stack that exceeds the inner depth', () => {
    const input = exactFitInput();
    input.enclosureInner = { ...input.enclosureInner, depthMm: 12 };

    const result = checkBoardEnclosureFit(input);

    expect(result.ok).toBe(false);
    const blocker = result.blockers.find((b) => b.code === 'depth-deficit');
    expect(blocker).toBeDefined();
    expect(blocker?.message).toContain('0.6');
    expect(result.margins.topMm).toBeCloseTo(-0.6, 6);
  });

  it('blocks a tall capacitor inside a keepout with a lower max Z-height', () => {
    const input = exactFitInput();
    input.keepouts = [
      { xMm: 10, yMm: 10, widthMm: 30, heightMm: 2, rectHeightMm: 30, side: 'top' },
    ];
    input.components = [
      {
        ref: 'C12',
        xMm: 15,
        yMm: 15,
        widthMm: 5,
        heightMm: 5,
        side: 'top',
        zHeightMm: 5,
      },
    ];

    const result = checkBoardEnclosureFit(input);

    expect(result.ok).toBe(false);
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0].code).toBe('keepout-violation');
    expect(result.blockers[0].message).toContain('C12');
    expect(result.blockers[0].message).toContain('5');
    expect(result.blockers[0].message).toContain('2');
    expect(result.blockers[0].message).toContain('3');
  });

  it('does not flag a tall component on the opposite side or outside the keepout', () => {
    const input = exactFitInput();
    input.keepouts = [
      { xMm: 10, yMm: 10, widthMm: 30, heightMm: 2, rectHeightMm: 30, side: 'top' },
    ];
    input.components = [
      // Same footprint area, but on the bottom side.
      { ref: 'C20', xMm: 15, yMm: 15, widthMm: 5, heightMm: 5, side: 'bottom', zHeightMm: 5 },
      // Same side, but outside the keepout rect.
      { ref: 'L3', xMm: 60, yMm: 60, widthMm: 5, heightMm: 5, side: 'top', zHeightMm: 5 },
      // Inside the keepout, but under the Z-height limit.
      { ref: 'R7', xMm: 20, yMm: 20, widthMm: 2, heightMm: 1, side: 'top', zHeightMm: 1.5 },
    ];

    const result = checkBoardEnclosureFit(input);

    expect(result.ok).toBe(true);
    expect(result.blockers).toEqual([]);
  });

  it('fails closed on NaN input with invalid-input and zeroed uncomputable margins', () => {
    const input = exactFitInput();
    input.board = { ...input.board, widthMm: Number.NaN };

    const result = checkBoardEnclosureFit(input);

    expect(result.ok).toBe(false);
    expect(result.blockers.some((b) => b.code === 'invalid-input')).toBe(true);
    expect(result.blockers[0].message).toContain('board.widthMm');
    // x margin cannot be computed from NaN; y/top still are.
    expect(result.margins.xMm).toBe(0);
    expect(result.margins.yMm).toBe(0);
    expect(result.margins.topMm).toBeCloseTo(0, 6);
    expect(result.margins.bottomMm).toBe(3);
  });

  it('fails closed on a negative dimension', () => {
    const input = exactFitInput();
    input.clearanceMm = -1;

    const result = checkBoardEnclosureFit(input);

    expect(result.ok).toBe(false);
    expect(result.blockers.some((b) => b.code === 'invalid-input')).toBe(true);
  });
});
