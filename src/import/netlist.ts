import type { ImportIssue } from './types';

export interface NetlistComponent { ref: string; value: string; footprint: string; mpn: string | null }
export interface NetlistNode { ref: string; pin: string; pinFunction: string | null; pinType: string | null }
export interface NetlistNet { name: string; nodes: NetlistNode[] }
export interface NetlistResult {
  ok: boolean;
  errors: ImportIssue[];
  blockers: ImportIssue[];
  components: NetlistComponent[];
  nets: NetlistNet[];
}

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
      if (!closed) return { tokens, error: 'Unterminated quoted string in netlist' };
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
    if (tok === undefined) throw new Error('Unexpected end of netlist');
    if (tok === ')') throw new Error('Unexpected ")" in netlist');
    if (tok !== '(') return tok.startsWith('"') ? tok.slice(1) : tok;
    const list: Sexpr[] = [];
    while (pos < tokens.length && tokens[pos] !== ')') list.push(parseOne());
    if (pos >= tokens.length) throw new Error('Unbalanced parentheses in netlist');
    pos += 1;
    return list;
  };
  try {
    if (tokens.length === 0) return { root: null, error: 'Netlist is empty' };
    const root = parseOne();
    if (pos !== tokens.length) return { root: null, error: 'Trailing content after netlist root' };
    return { root, error: null };
  } catch (e: unknown) {
    return { root: null, error: e instanceof Error ? e.message : 'Netlist parse failed' };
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

/** Parse a KiCad S-expression netlist (.net). Fail-closed on malformed input. */
export function parseKiCadNetlist(text: string): NetlistResult {
  const errors: ImportIssue[] = [];
  const blockers: ImportIssue[] = [];
  const err = (code: string, message: string): ImportIssue => ({ severity: 'error', code, message });
  const blk = (code: string, message: string, refdes?: string): ImportIssue => ({
    severity: 'blocker', code, message, ...(refdes ? { refdes } : {}),
  });

  const { tokens, error: tokErr } = tokenize(text);
  if (tokErr) errors.push(err('lex-error', tokErr));
  const { root, error: parseErr } = tokErr ? { root: null, error: null } : parseTree(tokens);
  if (parseErr) errors.push(err('parse-error', parseErr));
  if (!root || errors.length > 0) return { ok: false, errors, blockers, components: [], nets: [] };
  if (head(root) !== 'export') {
    return { ok: false, errors: [err('not-kicad-netlist', 'Root is not (export ...); not a KiCad netlist')], blockers, components: [], nets: [] };
  }

  const components: NetlistComponent[] = [];
  const seen = new Set<string>();
  for (const comp of children(child(root, 'components') ?? [], 'comp')) {
    const ref = atom(child(comp, 'ref'));
    if (ref === '') continue;
    if (seen.has(ref)) blockers.push(blk('duplicate-reference', `Component ${ref} appears twice`, ref));
    seen.add(ref);
    let mpn: string | null = null;
    for (const prop of children(comp, 'property')) {
      if (atom(child(prop, 'name')).toLowerCase() === 'mpn') mpn = atom(child(prop, 'value')) || null;
    }
    components.push({ ref, value: atom(child(comp, 'value')), footprint: atom(child(comp, 'footprint')), mpn });
  }

  const nets: NetlistNet[] = [];
  for (const net of children(child(root, 'nets') ?? [], 'net')) {
    const name = atom(child(net, 'name'));
    const nodes: NetlistNode[] = children(net, 'node').map((n) => ({
      ref: atom(child(n, 'ref')),
      pin: atom(child(n, 'pin')),
      pinFunction: atom(child(n, 'pinfunction')) || null,
      pinType: atom(child(n, 'pintype')) || null,
    }));
    nets.push({ name, nodes });
    for (const node of nodes) {
      if (node.ref !== '' && !seen.has(node.ref)) {
        blockers.push(blk('node-unknown-component', `Net ${name} references unknown component ${node.ref}`, node.ref));
      }
    }
    if (nodes.length < 2 && !name.toLowerCase().startsWith('unconnected-')) {
      blockers.push(blk('single-node-net', `Net ${name} has fewer than 2 nodes`));
    }
  }

  components.sort((a, b) => a.ref.localeCompare(b.ref));
  nets.sort((a, b) => a.name.localeCompare(b.name));
  blockers.sort((a, b) => a.code.localeCompare(b.code) || a.message.localeCompare(b.message));
  return { ok: errors.length === 0 && blockers.length === 0, errors, blockers, components, nets };
}
