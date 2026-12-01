export interface FitBlocker {
  code: string;
  message: string;
}

export interface BoardDimsMm {
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  maxComponentHeightTopMm: number;
  maxComponentHeightBottomMm: number;
}

export interface EnclosureInnerMm {
  widthMm: number;
  heightMm: number;
  depthMm: number;
}

/**
 * A keepout limits component Z-height inside a board-local rectangle.
 * `heightMm` here is the MAX ALLOWED component Z-height (protrusion from
 * the board surface on `side`) for any component overlapping the rect —
 * it is not an available-depth budget. The rectangle itself is
 * xMm/yMm + widthMm x rectHeightMm; when rectHeightMm is omitted the
 * rectangle's Y extent falls back to heightMm (single-field callers).
 */
export interface FitKeepout {
  xMm: number;
  yMm: number;
  widthMm: number;
  /** Max allowed component Z-height inside the rect. */
  heightMm: number;
  side: 'top' | 'bottom';
  /** Rectangle Y extent in the board plane. Defaults to heightMm. */
  rectHeightMm?: number;
}

/**
 * A placed component in board-local coordinates. `widthMm`/`heightMm` are
 * the footprint size in the board plane; `zHeightMm` is how far the part
 * protrudes from the board surface on `side`.
 */
export interface FitComponent {
  ref: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  side: 'top' | 'bottom';
  zHeightMm: number;
}

export interface BoardOffsetMm {
  xMm: number;
  yMm: number;
  /** Free space between enclosure inner floor and the tip of the tallest bottom-side component. */
  bottomGapMm: number;
}

export interface BoardEnclosureFitInput {
  board: BoardDimsMm;
  enclosureInner: EnclosureInnerMm;
  clearanceMm: number;
  keepouts?: FitKeepout[];
  components?: FitComponent[];
  boardOffsetMm?: BoardOffsetMm;
}

export interface FitMarginsMm {
  /** Inner width minus board width minus 2*clearance (total, both sides). Negative = deficit. */
  xMm: number;
  /** Inner height minus board height minus 2*clearance (total, both sides). Negative = deficit. */
  yMm: number;
  /** Depth minus (bottomGap + bottom height + thickness + top height + clearance). Negative = deficit. */
  topMm: number;
  /** Free space below the tallest bottom-side component (= bottomGapMm, 0 when no offset given). */
  bottomMm: number;
}

export interface BoardEnclosureFitResult {
  ok: boolean;
  blockers: FitBlocker[];
  margins: FitMarginsMm;
}

/** Round to 6 decimal places (nanometre) to kill binary FP noise; normalizes -0 to 0. */
function round6(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}

/** Format a mm value without FP noise, e.g. 0.10000000000000142 -> "0.1". */
function fmt(value: number): string {
  return String(round6(value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function rectsOverlap(
  a: { xMm: number; yMm: number; widthMm: number; heightMm: number },
  b: { xMm: number; yMm: number; widthMm: number; heightMm: number },
): boolean {
  const overlapX =
    Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm);
  const overlapY =
    Math.min(a.yMm + a.heightMm, b.yMm + b.heightMm) - Math.max(a.yMm, b.yMm);
  return overlapX > 0 && overlapY > 0;
}

/**
 * Check that a board (with its tallest components) fits inside an enclosure.
 *
 * Fail-closed: any non-finite or negative numeric input (or a malformed
 * side/ref/array at runtime) yields an `invalid-input` blocker and ok=false.
 * Margins are still computed per-axis when every value that axis needs is
 * finite; otherwise that margin is 0.
 *
 * Horizontal: board + 2*clearance must fit the inner width/height.
 * Vertical: bottomGap + bottomHeight + thickness + topHeight + clearance
 * must fit the inner depth (bottomGap defaults to 0 without an offset).
 * Keepouts: a component whose footprint overlaps a keepout rect on the same
 * side must have zHeightMm <= keepout.heightMm (the max allowed Z-height).
 */
export function checkBoardEnclosureFit(
  input: BoardEnclosureFitInput,
): BoardEnclosureFitResult {
  const blockers: FitBlocker[] = [];
  const invalidFields: string[] = [];

  const checkNumber = (label: string, value: unknown): void => {
    if (!isFiniteNumber(value) || value < 0) invalidFields.push(label);
  };

  const safeInput: Partial<BoardEnclosureFitInput> =
    input !== null && typeof input === 'object' ? input : {};
  const board = safeInput.board;
  const inner = safeInput.enclosureInner;
  const clearance = safeInput.clearanceMm;
  const offset = safeInput.boardOffsetMm;
  const keepouts = safeInput.keepouts;
  const components = safeInput.components;

  if (board === null || typeof board !== 'object') {
    invalidFields.push('board');
  } else {
    checkNumber('board.widthMm', board.widthMm);
    checkNumber('board.heightMm', board.heightMm);
    checkNumber('board.thicknessMm', board.thicknessMm);
    checkNumber('board.maxComponentHeightTopMm', board.maxComponentHeightTopMm);
    checkNumber('board.maxComponentHeightBottomMm', board.maxComponentHeightBottomMm);
  }
  if (inner === null || typeof inner !== 'object') {
    invalidFields.push('enclosureInner');
  } else {
    checkNumber('enclosureInner.widthMm', inner.widthMm);
    checkNumber('enclosureInner.heightMm', inner.heightMm);
    checkNumber('enclosureInner.depthMm', inner.depthMm);
  }
  checkNumber('clearanceMm', clearance);

  if (offset !== undefined) {
    if (offset === null || typeof offset !== 'object') {
      invalidFields.push('boardOffsetMm');
    } else {
      checkNumber('boardOffsetMm.xMm', offset.xMm);
      checkNumber('boardOffsetMm.yMm', offset.yMm);
      checkNumber('boardOffsetMm.bottomGapMm', offset.bottomGapMm);
    }
  }

  const keepoutList: FitKeepout[] = [];
  if (keepouts !== undefined) {
    if (!Array.isArray(keepouts)) {
      invalidFields.push('keepouts');
    } else {
      keepouts.forEach((keepout, index) => {
        if (keepout === null || typeof keepout !== 'object') {
          invalidFields.push(`keepouts[${index}]`);
          return;
        }
        checkNumber(`keepouts[${index}].xMm`, keepout.xMm);
        checkNumber(`keepouts[${index}].yMm`, keepout.yMm);
        checkNumber(`keepouts[${index}].widthMm`, keepout.widthMm);
        checkNumber(`keepouts[${index}].heightMm`, keepout.heightMm);
        if (keepout.rectHeightMm !== undefined) {
          checkNumber(`keepouts[${index}].rectHeightMm`, keepout.rectHeightMm);
        }
        if (keepout.side !== 'top' && keepout.side !== 'bottom') {
          invalidFields.push(`keepouts[${index}].side`);
        }
        keepoutList.push(keepout);
      });
    }
  }

  const componentList: FitComponent[] = [];
  if (components !== undefined) {
    if (!Array.isArray(components)) {
      invalidFields.push('components');
    } else {
      components.forEach((component, index) => {
        if (component === null || typeof component !== 'object') {
          invalidFields.push(`components[${index}]`);
          return;
        }
        if (typeof component.ref !== 'string') {
          invalidFields.push(`components[${index}].ref`);
        }
        checkNumber(`components[${index}].xMm`, component.xMm);
        checkNumber(`components[${index}].yMm`, component.yMm);
        checkNumber(`components[${index}].widthMm`, component.widthMm);
        checkNumber(`components[${index}].heightMm`, component.heightMm);
        checkNumber(`components[${index}].zHeightMm`, component.zHeightMm);
        if (component.side !== 'top' && component.side !== 'bottom') {
          invalidFields.push(`components[${index}].side`);
        }
        componentList.push(component);
      });
    }
  }

  const hasInvalid = invalidFields.length > 0;
  if (hasInvalid) {
    blockers.push({
      code: 'invalid-input',
      message: `Invalid input: ${invalidFields.join(', ')} must be finite and >= 0 (side must be 'top' or 'bottom', ref must be a string).`,
    });
  }

  // Margins: computed per axis when every needed value is finite, else 0.
  const bottomGap =
    offset !== undefined && offset !== null && typeof offset === 'object'
      ? offset.bottomGapMm
      : 0;

  const xMargin =
    board && inner && isFiniteNumber(board.widthMm) && isFiniteNumber(inner.widthMm) && isFiniteNumber(clearance)
      ? round6(inner.widthMm - board.widthMm - 2 * clearance)
      : 0;
  const yMargin =
    board && inner && isFiniteNumber(board.heightMm) && isFiniteNumber(inner.heightMm) && isFiniteNumber(clearance)
      ? round6(inner.heightMm - board.heightMm - 2 * clearance)
      : 0;
  const topMargin =
    board &&
    inner &&
    isFiniteNumber(board.maxComponentHeightBottomMm) &&
    isFiniteNumber(board.thicknessMm) &&
    isFiniteNumber(board.maxComponentHeightTopMm) &&
    isFiniteNumber(inner.depthMm) &&
    isFiniteNumber(clearance) &&
    isFiniteNumber(bottomGap)
      ? round6(
          inner.depthMm -
            (bottomGap +
              board.maxComponentHeightBottomMm +
              board.thicknessMm +
              board.maxComponentHeightTopMm +
              clearance),
        )
      : 0;
  const bottomMargin = isFiniteNumber(bottomGap) ? round6(bottomGap) : 0;

  const margins: FitMarginsMm = {
    xMm: xMargin,
    yMm: yMargin,
    topMm: topMargin,
    bottomMm: bottomMargin,
  };

  // Fit checks only run on valid inputs; invalid inputs already fail closed.
  if (!hasInvalid && board && inner && isFiniteNumber(clearance)) {
    const widthDeficit = round6(board.widthMm + 2 * clearance - inner.widthMm);
    if (widthDeficit > 0) {
      blockers.push({
        code: 'width-deficit',
        message: `Board width ${fmt(board.widthMm)}mm + 2*clearance ${fmt(2 * clearance)}mm = ${fmt(board.widthMm + 2 * clearance)}mm exceeds enclosure inner width ${fmt(inner.widthMm)}mm by ${fmt(widthDeficit)}mm (deficit ${fmt(widthDeficit)}mm).`,
      });
    }
    const heightDeficit = round6(board.heightMm + 2 * clearance - inner.heightMm);
    if (heightDeficit > 0) {
      blockers.push({
        code: 'height-deficit',
        message: `Board height ${fmt(board.heightMm)}mm + 2*clearance ${fmt(2 * clearance)}mm = ${fmt(board.heightMm + 2 * clearance)}mm exceeds enclosure inner height ${fmt(inner.heightMm)}mm by ${fmt(heightDeficit)}mm (deficit ${fmt(heightDeficit)}mm).`,
      });
    }
    const stackMm =
      bottomGap +
      board.maxComponentHeightBottomMm +
      board.thicknessMm +
      board.maxComponentHeightTopMm +
      clearance;
    const depthDeficit = round6(stackMm - inner.depthMm);
    if (depthDeficit > 0) {
      blockers.push({
        code: 'depth-deficit',
        message: `Vertical stack bottomGap ${fmt(bottomGap)}mm + bottom component height ${fmt(board.maxComponentHeightBottomMm)}mm + board thickness ${fmt(board.thicknessMm)}mm + top component height ${fmt(board.maxComponentHeightTopMm)}mm + clearance ${fmt(clearance)}mm = ${fmt(stackMm)}mm exceeds enclosure inner depth ${fmt(inner.depthMm)}mm by ${fmt(depthDeficit)}mm (deficit ${fmt(depthDeficit)}mm).`,
      });
    }

    for (const component of componentList) {
      for (const keepout of keepoutList) {
        if (component.side !== keepout.side) continue;
        const rectHeightMm = keepout.rectHeightMm ?? keepout.heightMm;
        if (!rectsOverlap(component, { ...keepout, heightMm: rectHeightMm })) continue;
        const excess = round6(component.zHeightMm - keepout.heightMm);
        if (excess > 0) {
          blockers.push({
            code: 'keepout-violation',
            message: `Component ${component.ref} on ${component.side} side has Z-height ${fmt(component.zHeightMm)}mm exceeding keepout max allowed height ${fmt(keepout.heightMm)}mm by ${fmt(excess)}mm (keepout rect at x=${fmt(keepout.xMm)}mm, y=${fmt(keepout.yMm)}mm, ${fmt(keepout.widthMm)}x${fmt(rectHeightMm)}mm on ${keepout.side} side).`,
          });
        }
      }
    }
  }

  return { ok: blockers.length === 0, blockers, margins };
}
