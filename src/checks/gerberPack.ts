import { fileExtension } from '../import/classify';

export interface GerberPackBlocker {
  code: string;
  message: string;
}

export interface GerberPackFound {
  copperTop: boolean;
  copperBottom: boolean;
  /** Distinct inner copper layers identified (In1..In30 / .g1-.g30). */
  innerLayers: number;
  solderMaskTop: boolean;
  solderMaskBottom: boolean;
  silkTop: boolean;
  silkBottom: boolean;
  outline: boolean;
  drill: boolean;
  pasteTop: boolean;
  pasteBottom: boolean;
  /** Files not identified as any layer (extensionless, generic, other). */
  unknown: number;
}

export interface GerberPackResult {
  ok: boolean;
  blockers: GerberPackBlocker[];
  found: GerberPackFound;
}

export interface GerberPackOptions {
  /** Total copper layer count (>=2, even). Expected inner = layers - 2. */
  layers?: number;
}

const DRILL_EXTENSIONS = new Set(['.drl', '.xln', '.exc', '.ncd', '.nc']);

/** Basename without directory parts. */
function baseName(name: string): string {
  const normalized = name.replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

/** Stem: basename minus final extension (when it has one). */
function stemOf(base: string): string {
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

// KiCad suffixes appear at end of stem (or basename for dot-suffix names
// without a Gerber extension). Separators may be '_', '.' or '-'.
const SEP = '[_.\\-]';
function suffixPattern(inner: string): RegExp {
  return new RegExp(`(?:^|${SEP})${inner}$`, 'i');
}

const RE = {
  copperTop: suffixPattern(`f${SEP}cu`),
  copperBottom: suffixPattern(`b${SEP}cu`),
  inner: new RegExp(`(?:^|${SEP})in(\\d{1,2})${SEP}cu$`, 'i'),
  maskTop: suffixPattern(`f${SEP}mask`),
  maskBottom: suffixPattern(`b${SEP}mask`),
  // F_Silkscreen, F.SilkS, F_SilkS, F.Silkscreen, F_Silk
  silkTop: suffixPattern(`f${SEP}silk(?:screen|s)?`),
  silkBottom: suffixPattern(`b${SEP}silk(?:screen|s)?`),
  outline: suffixPattern(`edge${SEP}cuts`),
  pasteTop: suffixPattern(`f${SEP}paste`),
  pasteBottom: suffixPattern(`b${SEP}paste`),
};

type LayerHit =
  | 'copperTop'
  | 'copperBottom'
  | 'solderMaskTop'
  | 'solderMaskBottom'
  | 'silkTop'
  | 'silkBottom'
  | 'outline'
  | 'pasteTop'
  | 'pasteBottom'
  | 'drill';

function classifyOne(
  name: string,
  innerSet: Set<number>,
): LayerHit | 'inner' | null {
  if (typeof name !== 'string' || name.trim() === '') return null;
  const base = baseName(name.trim());
  if (base === '' || base === '.' || base === '..') return null;
  const ext = fileExtension(base);
  const stem = stemOf(base);

  // Drill is by extension only (see src/import/classify.ts); a .drl
  // file is never re-interpreted as a copper layer by its name.
  if (DRILL_EXTENSIONS.has(ext)) return 'drill';

  // 1) KiCad layer suffix on stem, then on full basename (dot-suffix
  // names such as board-F.SilkS with the suffix as final segment).
  for (const candidate of [stem, base]) {
    const innerMatch = RE.inner.exec(candidate);
    if (innerMatch) {
      const n = Number(innerMatch[1]);
      if (n >= 1 && n <= 30) {
        innerSet.add(n);
        return 'inner';
      }
      return null;
    }
    if (RE.copperTop.test(candidate)) return 'copperTop';
    if (RE.copperBottom.test(candidate)) return 'copperBottom';
    if (RE.maskTop.test(candidate)) return 'solderMaskTop';
    if (RE.maskBottom.test(candidate)) return 'solderMaskBottom';
    if (RE.silkTop.test(candidate)) return 'silkTop';
    if (RE.silkBottom.test(candidate)) return 'silkBottom';
    if (RE.outline.test(candidate)) return 'outline';
    if (RE.pasteTop.test(candidate)) return 'pasteTop';
    if (RE.pasteBottom.test(candidate)) return 'pasteBottom';
  }

  // 2) Protel-style extension fallback.
  switch (ext) {
    case '.gtl':
      return 'copperTop';
    case '.gbl':
      return 'copperBottom';
    case '.gts':
      return 'solderMaskTop';
    case '.gbs':
      return 'solderMaskBottom';
    case '.gto':
      return 'silkTop';
    case '.gbo':
      return 'silkBottom';
    case '.gtp':
      return 'pasteTop';
    case '.gbp':
      return 'pasteBottom';
    case '.gm1':
    case '.gko':
      return 'outline';
    default:
      break;
  }
  const innerExt = /^\.g(\d{1,2})$/.exec(ext);
  if (innerExt) {
    const n = Number(innerExt[1]);
    if (n >= 1 && n <= 30) {
      innerSet.add(n);
      return 'inner';
    }
  }
  // Generic .gbr/.ger, extensionless, and everything else: unknown.
  // Never assumed to be a required layer.
  return null;
}

/**
 * Check a Gerber manufacturing pack for completeness by file names only.
 * Ok requires copper top+bottom, solder mask top+bottom, outline, drill.
 * Inner count comes only from identified In*_Cu / .gN files.
 */
export function checkGerberPack(
  fileNames: string[],
  opts?: GerberPackOptions,
): GerberPackResult {
  const found: GerberPackFound = {
    copperTop: false,
    copperBottom: false,
    innerLayers: 0,
    solderMaskTop: false,
    solderMaskBottom: false,
    silkTop: false,
    silkBottom: false,
    outline: false,
    drill: false,
    pasteTop: false,
    pasteBottom: false,
    unknown: 0,
  };
  const innerSet = new Set<number>();
  const names = Array.isArray(fileNames) ? fileNames : [];

  for (const name of names) {
    const hit = classifyOne(name, innerSet);
    if (hit === null) found.unknown += 1;
    else if (hit === 'inner') {
      /* counted via innerSet */
    } else found[hit] = true;
  }
  found.innerLayers = innerSet.size;

  const blockers: GerberPackBlocker[] = [];
  if (!found.copperTop)
    blockers.push({
      code: 'MISSING_COPPER_TOP',
      message: 'Missing top copper layer (e.g. *-F_Cu.gbr or *.gtl).',
    });
  if (!found.copperBottom)
    blockers.push({
      code: 'MISSING_COPPER_BOTTOM',
      message: 'Missing bottom copper layer (e.g. *-B_Cu.gbr or *.gbl).',
    });
  if (!found.solderMaskTop)
    blockers.push({
      code: 'MISSING_SOLDER_MASK_TOP',
      message: 'Missing top solder mask (e.g. *-F_Mask.gbr or *.gts).',
    });
  if (!found.solderMaskBottom)
    blockers.push({
      code: 'MISSING_SOLDER_MASK_BOTTOM',
      message: 'Missing bottom solder mask (e.g. *-B_Mask.gbr or *.gbs).',
    });
  if (!found.outline)
    blockers.push({
      code: 'MISSING_OUTLINE',
      message: 'Missing board outline (e.g. *-Edge_Cuts.gbr or *.gm1/*.gko).',
    });
  if (!found.drill)
    blockers.push({
      code: 'MISSING_DRILL',
      message: 'Missing drill file (e.g. *.drl).',
    });

  if (opts?.layers !== undefined) {
    const layers = opts.layers;
    if (!Number.isInteger(layers) || layers < 2 || layers % 2 !== 0) {
      blockers.push({
        code: 'INVALID_LAYER_COUNT',
        message: `Invalid layer count ${String(layers)}: expected an even integer >= 2.`,
      });
    } else {
      const expectedInner = layers - 2;
      if (found.innerLayers !== expectedInner) {
        blockers.push({
          code: 'INNER_LAYER_MISMATCH',
          message: `Expected ${expectedInner} inner copper layer(s) for a ${layers}-layer board, found ${found.innerLayers}.`,
        });
      }
    }
  }

  blockers.sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : a.message < b.message ? -1 : a.message > b.message ? 1 : 0,
  );
  return { ok: blockers.length === 0, blockers, found };
}
