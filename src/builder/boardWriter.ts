/**
 * PCB placement draft: deterministic grid placement of composed components
 * on a rectangular board, emitted as a minimal .kicad_pcb.
 *
 * Honesty rules: this is an UNROUTED placement draft. Footprint names and
 * values come from the composed design; coordinates are grid layout, not
 * engineered placement; no tracks, zones, or pad geometry are invented.
 * The file must be opened in KiCad, placed/routed properly, and DRC'd
 * there (or via kicad-cli through the bridge) before fabrication.
 * Fail-closed: empty designs and boards too small for the grid refuse.
 */

import type { ComposedComponent } from './compose';

export interface PlacedComponent {
  ref: string;
  value: string;
  footprint: string;
  xMm: number;
  yMm: number;
}

export interface BoardDraftResult {
  ok: boolean;
  blockers: { code: string; message: string }[];
  placements: PlacedComponent[];
  /** .kicad_pcb text; '' unless ok. */
  boardText: string;
}

const MARGIN_MM = 6;
const CELL_W_MM = 12;
const CELL_H_MM = 9;

function esc(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function num(n: number): string {
  return Number(n.toFixed(3)).toString();
}

export function generateBoardDraft(
  components: ComposedComponent[],
  board: { widthMm: number; heightMm: number },
): BoardDraftResult {
  const blockers: { code: string; message: string }[] = [];
  if (!Number.isFinite(board.widthMm) || !Number.isFinite(board.heightMm) || board.widthMm <= 0 || board.heightMm <= 0) {
    return { ok: false, blockers: [{ code: 'invalid-board', message: 'Board width and height must be positive numbers.' }], placements: [], boardText: '' };
  }
  if (components.length === 0) {
    return { ok: false, blockers: [{ code: 'no-components', message: 'Compose blocks first — there is nothing to place.' }], placements: [], boardText: '' };
  }

  // Compare against the serialized outline as well as the input dimensions:
  // a grid origin at the margin must be strictly inside the emitted board.
  const gridSlots = (extentMm: number, cellMm: number): number => {
    const outlineMm = Number(num(extentMm));
    if (outlineMm <= MARGIN_MM) return 0;
    return Math.max(1, Math.floor((outlineMm - MARGIN_MM) / cellMm));
  };
  const cols = gridSlots(board.widthMm, CELL_W_MM);
  const rows = gridSlots(board.heightMm, CELL_H_MM);
  if (cols * rows < components.length) {
    blockers.push({
      code: 'board-too-small',
      message: `Board ${board.widthMm} x ${board.heightMm} mm fits ${cols * rows} grid cells but the design has ${components.length} components. Enlarge the board.`,
    });
    return { ok: false, blockers, placements: [], boardText: '' };
  }

  const placements: PlacedComponent[] = components.map((c, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      ref: c.ref,
      value: c.value,
      footprint: c.footprint,
      xMm: MARGIN_MM + col * CELL_W_MM,
      yMm: MARGIN_MM + row * CELL_H_MM,
    };
  });

  const lines: string[] = [
    '(kicad_pcb',
    '  (version 20221018)',
    '  (generator "Hardware Studio placement draft - UNROUTED; verify place/route/DRC in KiCad")',
    '  (general (thickness 1.6))',
    '  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))',
    `  (gr_rect (start 0 0) (end ${num(board.widthMm)} ${num(board.heightMm)}) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts"))`,
  ];
  for (const p of placements) {
    lines.push(
      `  (footprint "${esc(p.footprint)}" (layer "F.Cu") (at ${num(p.xMm)} ${num(p.yMm)}) (property "Reference" "${esc(p.ref)}") (property "Value" "${esc(p.value)}"))`,
    );
  }
  lines.push(')', '');

  return { ok: true, blockers: [], placements, boardText: lines.join('\n') };
}
