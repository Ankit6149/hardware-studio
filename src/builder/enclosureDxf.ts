/** A rectangular cutout. `xMm`/`yMm` is its lower-left corner. */
export interface PanelCutout {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/** A circular screw hole. `xMm`/`yMm` is its centre. */
export interface PanelScrewHole {
  xMm: number;
  yMm: number;
  diameterMm: number;
}

export interface GeneratePanelDxfOptions {
  widthMm: number;
  heightMm: number;
  usbCutouts?: PanelCutout[];
  screwHoles?: PanelScrewHole[];
  cornerRadiusMm?: number;
}

function fail(message: string): never {
  throw new RangeError(message);
}

function requireFinite(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${name} must be a finite number, got ${String(value)}.`);
  }
  return value;
}

function requirePositive(name: string, value: unknown): number {
  const n = requireFinite(name, value);
  if (n <= 0) fail(`${name} must be > 0, got ${n}.`);
  return n;
}

function requireNonNegative(name: string, value: unknown): number {
  const n = requireFinite(name, value);
  if (n < 0) fail(`${name} must be >= 0, got ${n}.`);
  return n;
}

/** Exact JS number formatting: `Number(fmt(v)) === v`, so parse-back is exact. */
function fmt(value: number): string {
  return Object.is(value, -0) ? '0' : String(value);
}

/**
 * Generate an ASCII DXF for a flat enclosure panel.
 *
 * The panel spans (0, 0) to (widthMm, heightMm) in millimetres
 * (HEADER `$INSUNITS` = 4). The outline sits on layer OUTLINE, USB
 * cutouts (closed LWPOLYLINEs) on CUTOUT, and screw holes (CIRCLEs)
 * on HOLES. With no corner radius the outline is one closed
 * LWPOLYLINE; with `cornerRadiusMm > 0` it is 4 LINEs joined by
 * 4 quarter-circle ARCs, so the outline bounds stay exactly
 * widthMm x heightMm either way.
 *
 * Fail-closed: any non-finite or non-positive dimension, a cutout or
 * hole reaching outside the panel rectangle, a hole diameter larger
 * than the panel, or a corner radius above min(width, height) / 2
 * throws RangeError and no DXF is produced. Containment is checked
 * against the panel rectangle; cutouts/holes are not checked against
 * the rounded-corner exclusion zones or against each other.
 */
export function generatePanelDxf(options: GeneratePanelDxfOptions): string {
  if (options === null || typeof options !== 'object') {
    fail('generatePanelDxf requires an options object with widthMm and heightMm.');
  }
  const width = requirePositive('widthMm', options.widthMm);
  const height = requirePositive('heightMm', options.heightMm);
  const cornerRadius =
    options.cornerRadiusMm === undefined
      ? 0
      : requireNonNegative('cornerRadiusMm', options.cornerRadiusMm);
  const maxRadius = Math.min(width, height) / 2;
  if (cornerRadius > maxRadius) {
    fail(`cornerRadiusMm must be <= min(widthMm, heightMm) / 2 (${maxRadius}), got ${cornerRadius}.`);
  }

  const cutouts = options.usbCutouts === undefined ? [] : options.usbCutouts;
  if (!Array.isArray(cutouts)) fail('usbCutouts must be an array when provided.');
  const holes = options.screwHoles === undefined ? [] : options.screwHoles;
  if (!Array.isArray(holes)) fail('screwHoles must be an array when provided.');

  cutouts.forEach((cutout, i) => {
    const label = `usbCutouts[${i}]`;
    if (cutout === null || typeof cutout !== 'object') fail(`${label} must be an object.`);
    const x = requireFinite(`${label}.xMm`, cutout.xMm);
    const y = requireFinite(`${label}.yMm`, cutout.yMm);
    const w = requirePositive(`${label}.widthMm`, cutout.widthMm);
    const h = requirePositive(`${label}.heightMm`, cutout.heightMm);
    if (x < 0 || y < 0 || x + w > width || y + h > height) {
      fail(
        `${label} lies outside the panel: rect (${x}, ${y}) size ${w}x${h} ` +
          `does not fit in panel ${width}x${height}.`,
      );
    }
  });

  holes.forEach((hole, i) => {
    const label = `screwHoles[${i}]`;
    if (hole === null || typeof hole !== 'object') fail(`${label} must be an object.`);
    const x = requireFinite(`${label}.xMm`, hole.xMm);
    const y = requireFinite(`${label}.yMm`, hole.yMm);
    const diameter = requirePositive(`${label}.diameterMm`, hole.diameterMm);
    if (diameter > width || diameter > height) {
      fail(`${label}.diameterMm (${diameter}) is larger than the panel (${width}x${height}).`);
    }
    const radius = diameter / 2;
    if (x - radius < 0 || y - radius < 0 || x + radius > width || y + radius > height) {
      fail(
        `${label} lies outside the panel: centre (${x}, ${y}) diameter ${diameter} ` +
          `does not fit in panel ${width}x${height}.`,
      );
    }
  });

  const lines: string[] = [];
  const pair = (code: number, value: string | number): void => {
    lines.push(String(code), typeof value === 'number' ? fmt(value) : value);
  };

  const rectPolyline = (layer: string, x: number, y: number, w: number, h: number): void => {
    pair(0, 'LWPOLYLINE');
    pair(8, layer);
    pair(90, 4);
    pair(70, 1);
    pair(10, x);
    pair(20, y);
    pair(10, x + w);
    pair(20, y);
    pair(10, x + w);
    pair(20, y + h);
    pair(10, x);
    pair(20, y + h);
  };

  const line = (x1: number, y1: number, x2: number, y2: number): void => {
    pair(0, 'LINE');
    pair(8, 'OUTLINE');
    pair(10, x1);
    pair(20, y1);
    pair(11, x2);
    pair(21, y2);
  };

  const arc = (cx: number, cy: number, startAngle: number, endAngle: number): void => {
    pair(0, 'ARC');
    pair(8, 'OUTLINE');
    pair(10, cx);
    pair(20, cy);
    pair(40, cornerRadius);
    pair(50, startAngle);
    pair(51, endAngle);
  };

  pair(0, 'SECTION');
  pair(2, 'HEADER');
  pair(9, '$ACADVER');
  pair(1, 'AC1015');
  pair(9, '$INSUNITS');
  pair(70, 4);
  pair(0, 'ENDSEC');

  pair(0, 'SECTION');
  pair(2, 'ENTITIES');

  if (cornerRadius === 0) {
    rectPolyline('OUTLINE', 0, 0, width, height);
  } else {
    const r = cornerRadius;
    // Straight edges between the corner arcs, counter-clockwise.
    line(r, 0, width - r, 0);
    line(width, r, width, height - r);
    line(width - r, height, r, height);
    line(0, height - r, 0, r);
    // Quarter-circle corners; DXF arcs sweep counter-clockwise.
    arc(width - r, r, 270, 0);
    arc(width - r, height - r, 0, 90);
    arc(r, height - r, 90, 180);
    arc(r, r, 180, 270);
  }

  for (const cutout of cutouts) {
    rectPolyline('CUTOUT', cutout.xMm, cutout.yMm, cutout.widthMm, cutout.heightMm);
  }

  for (const hole of holes) {
    pair(0, 'CIRCLE');
    pair(8, 'HOLES');
    pair(10, hole.xMm);
    pair(20, hole.yMm);
    pair(40, hole.diameterMm / 2);
  }

  pair(0, 'ENDSEC');
  pair(0, 'EOF');

  return lines.join('\n') + '\n';
}
