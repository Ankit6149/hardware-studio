/**
 * Pure layout helpers for the wiring canvas: group composed endpoints by
 * component ref and assign deterministic coordinates. No geometry is
 * invented — positions are diagram layout only, never physical placement.
 */

export interface PinPoint {
  endpoint: string;
  ref: string;
  pin: string;
  x: number;
  y: number;
}

export interface RefColumn {
  ref: string;
  x: number;
  pins: PinPoint[];
}

export const PIN_ROW_H = 20;
export const COL_W = 150;
export const HEADER_H = 26;

export function groupEndpoints(endpoints: string[]): RefColumn[] {
  const byRef = new Map<string, string[]>();
  for (const ep of endpoints) {
    const dot = ep.lastIndexOf('.');
    if (dot <= 0) continue;
    const ref = ep.slice(0, dot);
    const list = byRef.get(ref) ?? [];
    list.push(ep);
    byRef.set(ref, list);
  }
  // Hub components (most pins, e.g. the MCU) first so the pins users wire
  // from are visible without scrolling; ref order breaks ties.
  const refs = [...byRef.keys()].sort(
    (a, b) => (byRef.get(b)?.length ?? 0) - (byRef.get(a)?.length ?? 0)
      || a.localeCompare(b, undefined, { numeric: true }),
  );
  return refs.map((ref, col) => {
    const x = 16 + col * COL_W;
    const pins = (byRef.get(ref) ?? [])
      .slice()
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((endpoint, row) => ({
        endpoint,
        ref,
        pin: endpoint.slice(endpoint.lastIndexOf('.') + 1),
        x: x + 10,
        y: HEADER_H + 14 + row * PIN_ROW_H,
      }));
    return { ref, x, pins };
  });
}

export function canvasSize(columns: RefColumn[]): { width: number; height: number } {
  const maxPins = columns.reduce((m, c) => Math.max(m, c.pins.length), 0);
  return {
    width: Math.max(320, 32 + columns.length * COL_W),
    height: HEADER_H + 28 + maxPins * PIN_ROW_H,
  };
}

export function pinByEndpoint(columns: RefColumn[]): Map<string, PinPoint> {
  const map = new Map<string, PinPoint>();
  for (const col of columns) for (const pin of col.pins) map.set(pin.endpoint, pin);
  return map;
}
