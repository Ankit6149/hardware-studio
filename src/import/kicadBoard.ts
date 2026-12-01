import type { ImportIssue } from './types';

export interface KiCadBoardOutline {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface KiCadBoardFootprint {
  ref: string;
  value: string;
  footprint: string;
  x: number;
  y: number;
  rotationDeg: number;
  layer: string;
}

export interface KiCadBoardResult {
  ok: boolean;
  errors: ImportIssue[];
  blockers: ImportIssue[];
  outlineMm: KiCadBoardOutline | null;
  footprints: KiCadBoardFootprint[];
}

// Aliases matching the file-name spelling, over the same shapes.
export type KicadBoardOutline = KiCadBoardOutline;
export type KicadBoardFootprint = KiCadBoardFootprint;
export type KicadBoardResult = KiCadBoardResult;

type Sexpr = string | Sexpr[];

function tokenize(text: string): { tokens: string[]; error: string | null } {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i += 1; continue; }
    if (c === '(' || c === ')') { tokens.push(c); i += 1; continue; }
    if (c === '"') {
      let j = i + 1;
      let val = '';
      let closed = false;
      while (j < text.length) {
        if (text[j] === '\\' && j + 1 < text.length) { val += text[j + 1]; j += 2; continue; }
        if (text[j] === '"') { closed = true; j += 1; break; }
        val += text[j]; j += 1;
      }
      if (!closed) return { tokens, error: 'Unterminated quoted string in KiCad board file' };
      tokens.push(`"${val}`);
      i = j;
      continue;
    }
    let j = i;
    while (j < text.length && !' \t\r\n()"'.includes(text[j])) j += 1;
    tokens.push(text.slice(i, j));
    i = j;
  }
  return { tokens, error: null };
}

function parseTree(tokens: string[]): { root: Sexpr | null; error: string | null } {
  let pos = 0;
  const parseOne = (): Sexpr => {
    const tok = tokens[pos];
    pos += 1;
    if (tok === undefined) throw new Error('Unexpected end of KiCad board file');
    if (tok === ')') throw new Error('Unexpected ")" in KiCad board file');
    if (tok !== '(') return tok.startsWith('"') ? tok.slice(1) : tok;
    const list: Sexpr[] = [];
    while (pos < tokens.length && tokens[pos] !== ')') list.push(parseOne());
    if (pos >= tokens.length) throw new Error('Unbalanced parentheses in KiCad board file');
    pos += 1;
    return list;
  };
  try {
    if (tokens.length === 0) return { root: null, error: 'KiCad board file is empty' };
    const root = parseOne();
    if (pos !== tokens.length) return { root: null, error: 'Trailing content after KiCad board root' };
    return { root, error: null };
  } catch (e: unknown) {
    return { root: null, error: e instanceof Error ? e.message : 'KiCad board parse failed' };
  }
}

function head(node: Sexpr): string {
  return Array.isArray(node) && typeof node[0] === 'string' ? node[0] : '';
}
function children(node: Sexpr, name: string): Sexpr[][] {
  if (!Array.isArray(node)) return [];
  return node.filter((c): c is Sexpr[] => Array.isArray(c) && head(c) === name);
}
function child(node: Sexpr, name: string): Sexpr[] | undefined { return children(node, name)[0]; }
function atom(node: Sexpr[] | undefined, index = 1): string {
  const v = node?.[index];
  return typeof v === 'string' ? v : '';
}

/** Exact mm/degree float as written in the file, or null when not a plain number. */
function parseCoord(raw: string): number | null {
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function layerOf(node: Sexpr[]): string {
  return atom(child(node, 'layer'));
}

function pointOf(node: Sexpr[], name: 'start' | 'end'): { x: number; y: number } | null {
  const pt = child(node, name);
  if (!pt) return null;
  const x = parseCoord(atom(pt, 1));
  const y = parseCoord(atom(pt, 2));
  return x === null || y === null ? null : { x, y };
}

/** Parse a KiCad board file (.kicad_pcb, S-expression). Fail-closed on malformed input. */
export function parseKiCadBoard(text: string): KiCadBoardResult {
  const errors: ImportIssue[] = [];
  const blockers: ImportIssue[] = [];
  const err = (code: string, message: string): ImportIssue => ({ severity: 'error', code, message });
  const blk = (code: string, message: string, refdes?: string): ImportIssue => ({
    severity: 'blocker', code, message, ...(refdes ? { refdes } : {}),
  });
  const fail = (): KiCadBoardResult => ({ ok: false, errors, blockers, outlineMm: null, footprints: [] });

  if (typeof text !== 'string' || text.trim() === '') {
    errors.push(err('parse-error', 'KiCad board file is empty'));
    return fail();
  }

  const { tokens, error: tokErr } = tokenize(text);
  if (tokErr) errors.push(err('lex-error', tokErr));
  const { root, error: parseErr } = tokErr ? { root: null, error: null } : parseTree(tokens);
  if (parseErr) errors.push(err('parse-error', parseErr));
  if (!root || errors.length > 0) return fail();
  if (head(root) !== 'kicad_pcb') {
    errors.push(err('not-kicad-pcb', 'Root is not (kicad_pcb ...); not a KiCad board file'));
    return fail();
  }

  // Board outline: bounding box of Edge.Cuts gr_line / gr_rect endpoints.
  const points: { x: number; y: number }[] = [];
  for (const shapeName of ['gr_line', 'gr_rect'] as const) {
    for (const shape of children(root, shapeName)) {
      if (layerOf(shape) !== 'Edge.Cuts') continue;
      for (const end of ['start', 'end'] as const) {
        if (!child(shape, end)) continue;
        const pt = pointOf(shape, end);
        if (pt === null) {
          blockers.push(blk('invalid-outline-coordinate', `Edge.Cuts ${shapeName} has a non-numeric (${end} ...) coordinate`));
        } else {
          points.push(pt);
        }
      }
    }
  }
  let outlineMm: KiCadBoardOutline | null = null;
  if (points.length > 0) {
    const minX = Math.min(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const maxX = Math.max(...points.map((p) => p.x));
    const maxY = Math.max(...points.map((p) => p.y));
    outlineMm = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  // Footprints: identity comes from the Reference property; never invented.
  const footprints: KiCadBoardFootprint[] = [];
  const seen = new Set<string>();
  for (const fp of children(root, 'footprint')) {
    const footprint = atom(fp, 1);
    let ref = '';
    let value = '';
    for (const prop of children(fp, 'property')) {
      const name = atom(prop, 1);
      if (name === 'Reference') ref = atom(prop, 2);
      else if (name === 'Value') value = atom(prop, 2);
    }
    if (ref === '') {
      blockers.push(blk(
        'missing-reference',
        `Footprint "${footprint || '(unnamed)'}" has no Reference property`,
      ));
      continue;
    }
    if (seen.has(ref)) blockers.push(blk('duplicate-reference', `Footprint ${ref} appears twice`, ref));
    seen.add(ref);

    const at = child(fp, 'at');
    const x = at ? parseCoord(atom(at, 1)) : null;
    const y = at ? parseCoord(atom(at, 2)) : null;
    const rotRaw = at ? atom(at, 3) : '';
    const rotationDeg = rotRaw === '' ? 0 : parseCoord(rotRaw);
    if (x === null || y === null || rotationDeg === null) {
      blockers.push(blk('invalid-footprint-position', `Footprint ${ref} has a missing or non-numeric (at ...) position`, ref));
      continue;
    }

    footprints.push({ ref, value, footprint, x, y, rotationDeg, layer: layerOf(fp) });
  }

  footprints.sort((a, b) => a.ref.localeCompare(b.ref));
  blockers.sort((a, b) => a.code.localeCompare(b.code) || a.message.localeCompare(b.message));
  return { ok: errors.length === 0 && blockers.length === 0, errors, blockers, outlineMm, footprints };
}

export const parseKicadBoard = parseKiCadBoard;
