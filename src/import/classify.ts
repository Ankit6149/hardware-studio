import type { ClassifiedFile, FileKind } from './types';

const GERBER_EXTENSIONS = new Set([
  '.gbr',
  '.ger',
  '.gtl',
  '.gbl',
  '.gts',
  '.gbs',
  '.gto',
  '.gbo',
  '.gm1',
  '.gko',
  '.gtp',
  '.gbp',
  '.g1',
  '.g2',
  '.g3',
]);
const DRILL_EXTENSIONS = new Set(['.drl', '.xln', '.exc', '.ncd', '.nc']);
const STEP_EXTENSIONS = new Set(['.step', '.stp']);
const GLB_EXTENSIONS = new Set(['.glb', '.gltf']);

/** Extract the lowercased extension (with dot) from a file name/path. */
export function fileExtension(name: string): string {
  const base = name.replace(/\\/g, '/');
  const lastSegment = base.slice(base.lastIndexOf('/') + 1);
  const dot = lastSegment.lastIndexOf('.');
  if (dot <= 0) return '';
  return lastSegment.slice(dot).toLowerCase();
}

/**
 * Classify a manufacturing file by extension:
 * gerber (.gbr/.gtl/.gbl/.gts/.gbs/.gto/.gbo/.gm1/.gko …),
 * drill (.drl/.xln), step (.step/.stp), glb (.glb/.gltf), else 'other'.
 * KiCad-style compound names such as `board-F_Cu.gtl` classify by their
 * final extension. `.drl` files with a Gerber job name still classify as
 * drill — classification is by extension only, never by guessed content.
 */
export function classifyFile(name: string): FileKind {
  const ext = fileExtension(name);
  // KiCad inner copper layers are .g1..g30+ (e.g. board-In30_Cu.g30).
  if (/^\.g\d{1,3}$/.test(ext)) return 'gerber';
  // Excellon drill files exported by KiCad can also end in `.gbr` job style
  // names only via explicit drill extensions; plain `.txt` drill maps stay
  // 'other' rather than being guessed.
  if (GERBER_EXTENSIONS.has(ext)) return 'gerber';
  if (DRILL_EXTENSIONS.has(ext)) return 'drill';
  if (STEP_EXTENSIONS.has(ext)) return 'step';
  if (GLB_EXTENSIONS.has(ext)) return 'glb';
  return 'other';
}

/** Classify many names into spine-friendly file records. */
export function classifyFiles(names: readonly string[]): ClassifiedFile[] {
  return names.map((name) => ({
    name,
    kind: classifyFile(name),
    extension: fileExtension(name),
  }));
}
