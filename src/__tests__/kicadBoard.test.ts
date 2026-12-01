import { describe, it, expect } from 'vitest';
import { parseKiCadBoard } from '../import/kicadBoard';
import { parseKiCadBoard as parseFromIndex } from '../import/index';

// Minimal realistic .kicad_pcb: Edge.Cuts rectangle 0,0-50,30 drawn as four
// gr_lines, plus two footprints (listed U1 before R1 to prove ref sorting).
const BOARD = `(kicad_pcb
  (version 20221018)
  (generator pcbnew)
  (general (thickness 1.6) (legacy_teardrops no))
  (paper "A4")
  (layers
    (0 "F.Cu" signal)
    (31 "B.Cu" signal)
    (44 "Edge.Cuts" user)
  )
  (gr_line (start 0 0) (end 50 0) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))
  (gr_line (start 50 0) (end 50 30) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))
  (gr_line (start 50 30) (end 0 30) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))
  (gr_line (start 0 30) (end 0 0) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))
  (footprint "Package_DFN_QFN:QFN-56-1EP_7x7mm_P0.4mm"
    (layer "F.Cu")
    (at 25.4 15)
    (property "Reference" "U1" (at 0 -5 0) (layer "F.SilkS"))
    (property "Value" "ESP32-S3" (at 0 5 0) (layer "F.Fab"))
  )
  (footprint "Resistor_SMD:R_0603_1608Metric"
    (layer "B.Cu")
    (at 10.49 12.245 90)
    (property "Reference" "R1" (at 0 -1.43 0) (layer "B.SilkS"))
    (property "Value" "10k" (at 0 1.43 0) (layer "B.Fab"))
  )
)`;

describe('parseKiCadBoard', () => {
  it('is re-exported from the import index', () => {
    expect(parseFromIndex).toBe(parseKiCadBoard);
  });

  it('extracts the Edge.Cuts outline bounding box in exact mm', () => {
    const r = parseKiCadBoard(BOARD);
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.blockers).toEqual([]);
    expect(r.outlineMm).toEqual({ minX: 0, minY: 0, maxX: 50, maxY: 30, width: 50, height: 30 });
  });

  it('extracts footprints sorted by ref with coordinates exactly as in the file', () => {
    const r = parseKiCadBoard(BOARD);
    expect(r.footprints.map((f) => f.ref)).toEqual(['R1', 'U1']);
    expect(r.footprints[0]).toEqual({
      ref: 'R1',
      value: '10k',
      footprint: 'Resistor_SMD:R_0603_1608Metric',
      x: 10.49,
      y: 12.245,
      rotationDeg: 90,
      layer: 'B.Cu',
    });
    // Exact float equality, not approximate: values come straight from the file.
    expect(r.footprints[0].x).toBe(10.49);
    expect(r.footprints[0].y).toBe(12.245);
    expect(r.footprints[1]).toEqual({
      ref: 'U1',
      value: 'ESP32-S3',
      footprint: 'Package_DFN_QFN:QFN-56-1EP_7x7mm_P0.4mm',
      x: 25.4,
      y: 15,
      rotationDeg: 0, // (at x y) without rotation defaults to 0
      layer: 'F.Cu',
    });
  });

  it('supports gr_rect outlines and ignores graphics on other layers', () => {
    const board = `(kicad_pcb (version 20221018)
      (gr_line (start -100 -100) (end 200 200) (layer "F.SilkS"))
      (gr_rect (start 5.5 2.25) (end 105.5 62.25) (stroke (width 0.1)) (fill none) (layer "Edge.Cuts"))
    )`;
    const r = parseKiCadBoard(board);
    expect(r.ok).toBe(true);
    expect(r.outlineMm).toEqual({ minX: 5.5, minY: 2.25, maxX: 105.5, maxY: 62.25, width: 100, height: 60 });
    expect(r.footprints).toEqual([]);
  });

  it('returns a null outline (not an error) when there is no Edge.Cuts geometry', () => {
    const r = parseKiCadBoard('(kicad_pcb (version 20221018))');
    expect(r.ok).toBe(true);
    expect(r.outlineMm).toBeNull();
    expect(r.footprints).toEqual([]);
  });

  it('fails closed on unbalanced parentheses', () => {
    const r = parseKiCadBoard('(kicad_pcb (footprint "Lib:R" (at 1 2))');
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toEqual(['parse-error']);
    expect(r.errors[0].message).toContain('Unbalanced');
    expect(r.outlineMm).toBeNull();
    expect(r.footprints).toEqual([]);
  });

  it('fails closed when the root is not (kicad_pcb ...)', () => {
    const r = parseKiCadBoard('(export (version "D") (components))');
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toEqual(['not-kicad-pcb']);
    expect(r.footprints).toEqual([]);
  });

  it('fails closed on empty input and unterminated quotes instead of guessing', () => {
    expect(parseKiCadBoard('   ').errors.map((e) => e.code)).toEqual(['parse-error']);
    const r = parseKiCadBoard('(kicad_pcb (footprint "Lib:R)');
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code)).toEqual(['lex-error']);
  });

  it('names a blocker for a footprint without a Reference property and excludes it', () => {
    const board = `(kicad_pcb (version 20221018)
      (footprint "Resistor_SMD:R_0603_1608Metric"
        (layer "F.Cu") (at 10 10)
        (property "Value" "10k" (at 0 1 0) (layer "F.Fab")))
      (footprint "Resistor_SMD:R_0603_1608Metric"
        (layer "F.Cu") (at 20 10)
        (property "Reference" "R2" (at 0 -1 0) (layer "F.SilkS"))
        (property "Value" "4.7k" (at 0 1 0) (layer "F.Fab")))
    )`;
    const r = parseKiCadBoard(board);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([]);
    expect(r.blockers).toHaveLength(1);
    expect(r.blockers[0].code).toBe('missing-reference');
    expect(r.blockers[0].severity).toBe('blocker');
    expect(r.blockers[0].message).toContain('Resistor_SMD:R_0603_1608Metric');
    expect(r.footprints.map((f) => f.ref)).toEqual(['R2']);
  });

  it('blocks a footprint with a non-numeric (at ...) instead of inventing a position', () => {
    const board = `(kicad_pcb (version 20221018)
      (footprint "Resistor_SMD:R_0603_1608Metric"
        (layer "F.Cu") (at ten 10)
        (property "Reference" "R1" (at 0 -1 0) (layer "F.SilkS")))
    )`;
    const r = parseKiCadBoard(board);
    expect(r.ok).toBe(false);
    expect(r.blockers.map((b) => b.code)).toEqual(['invalid-footprint-position']);
    expect(r.blockers[0].refdes).toBe('R1');
    expect(r.footprints).toEqual([]);
  });
});
