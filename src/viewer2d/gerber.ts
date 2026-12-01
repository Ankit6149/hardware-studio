/**
 * Fail-closed RS-274X (Gerber) subset parser.
 *
 * Supported: %FS..% (leading/trailing zero omission, absolute notation),
 * %MOMM/IN%, %ADDnn<shape>,<params>*%, G01/G1 linear interpolation,
 * D01 draw / D02 move / D03 flash, bare Dnn>=10 aperture select,
 * modal X/Y axis omission, G04 comments, M02 end of file.
 *
 * Anything else (arcs G02/G03, unknown extended commands, unknown
 * G/M/word codes, malformed blocks) produces a structured error and
 * `ok: false`. Parsing continues past recoverable errors so callers can
 * inspect partial geometry, but `ok` is only true for a clean file.
 *
 * All coordinates in `draws`, `flashes` and `bounds` are in millimetres.
 * Aperture `params` are kept in the file's declared units, as written.
 * `bounds` covers draw endpoints and flash centres (not aperture extents).
 */

export interface GerberError {
  code: string;
  message: string;
  line: number;
}

export interface GerberFormat {
  xInt: number;
  xDec: number;
  yInt: number;
  yDec: number;
}

export type GerberApertureShape = 'C' | 'R' | 'O' | 'other';

export interface GerberAperture {
  shape: GerberApertureShape;
  params: number[];
}

export interface GerberDraw {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  aperture: number;
}

export interface GerberFlash {
  x: number;
  y: number;
  aperture: number;
}

export interface GerberBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface GerberParseResult {
  ok: boolean;
  errors: GerberError[];
  units: 'mm' | 'in' | null;
  format: GerberFormat | null;
  apertures: Record<number, GerberAperture>;
  draws: GerberDraw[];
  flashes: GerberFlash[];
  bounds: GerberBounds | null;
}

const IN_TO_MM = 25.4;
const WORD_RE = /^([A-Z])([+-]?(?:\d+(?:\.\d*)?|\.\d+))/;
const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function countNewlines(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s[i] === '\n') n++;
  return n;
}

export function parseGerber(text: string): GerberParseResult {
  const errors: GerberError[] = [];
  const apertures: Record<number, GerberAperture> = {};
  const draws: GerberDraw[] = [];
  const flashes: GerberFlash[] = [];
  let units: 'mm' | 'in' | null = null;
  let format: GerberFormat | null = null;

  const fail = (code: string, message: string, line: number): void => {
    errors.push({ code, message, line });
  };

  if (typeof text !== 'string') {
    fail('invalid-input', 'parseGerber expects a string', 1);
    return { ok: false, errors, units, format, apertures, draws, flashes, bounds: null };
  }

  const src = text.replace(/^\uFEFF/, '');

  let zeroOmission: 'L' | 'T' = 'L';
  let mode: 'linear' | 'arc' = 'linear';
  let curX: number | null = null;
  let curY: number | null = null;
  let currentAperture: number | null = null;
  let lastOp: number | null = null;
  let seenM02 = false;

  const scale = (): number => (units === 'in' ? IN_TO_MM : 1);

  /** Decode one coordinate word (raw digit string) to mm, or null on error. */
  const decodeCoord = (
    raw: string,
    intDigits: number,
    decDigits: number,
    atLine: number,
  ): number | null => {
    if (raw.includes('.')) {
      const v = Number(raw);
      if (!Number.isFinite(v)) {
        fail('invalid-coordinate', `Invalid coordinate "${raw}"`, atLine);
        return null;
      }
      const out = v * scale();
      return out === 0 ? 0 : out;
    }
    let sign = 1;
    let digits = raw;
    if (digits.startsWith('+')) digits = digits.slice(1);
    else if (digits.startsWith('-')) {
      sign = -1;
      digits = digits.slice(1);
    }
    const total = intDigits + decDigits;
    if (digits.length > total) {
      fail(
        'invalid-coordinate',
        `Coordinate "${raw}" has ${digits.length} digits, format allows ${total}`,
        atLine,
      );
      return null;
    }
    // Leading-zero omission: supplied digits are the least significant, pad
    // on the left. Trailing-zero omission: pad on the right. The padded
    // integer divided by 10^dec is the exact value in file units.
    const padded =
      zeroOmission === 'L' ? digits.padStart(total, '0') : digits.padEnd(total, '0');
    const value = (sign * Number(padded)) / 10 ** decDigits;
    const out = value * scale();
    return out === 0 ? 0 : out;
  };

  const handleExtended = (rawCmd: string, atLine: number): void => {
    const cmd = rawCmd.replace(/\s+/g, '').toUpperCase();
    if (cmd === '') {
      fail('invalid-extended-command', 'Empty extended command %...%', atLine);
      return;
    }
    if (cmd.startsWith('FS')) {
      const m = /^FS([LT])([AI])X(\d)(\d)Y(\d)(\d)$/.exec(cmd);
      if (!m) {
        fail('invalid-format-spec', `Malformed format specification "%${cmd}*%"`, atLine);
        return;
      }
      if (format !== null) {
        fail('invalid-format-spec', 'Duplicate %FS% format specification', atLine);
        return;
      }
      if (m[2] === 'I') {
        fail('invalid-format-spec', 'Incremental notation (FS..I) is not supported', atLine);
      }
      const parsed: GerberFormat = {
        xInt: Number(m[3]),
        xDec: Number(m[4]),
        yInt: Number(m[5]),
        yDec: Number(m[6]),
      };
      if (
        parsed.xInt + parsed.xDec < 1 ||
        parsed.yInt + parsed.yDec < 1 ||
        parsed.xInt + parsed.xDec > 15 ||
        parsed.yInt + parsed.yDec > 15
      ) {
        fail('invalid-format-spec', `Unsupported coordinate digit counts in "%${cmd}*%"`, atLine);
        return;
      }
      format = parsed;
      zeroOmission = m[1] as 'L' | 'T';
      return;
    }
    if (cmd.startsWith('MO')) {
      const m = /^MO(MM|IN)$/.exec(cmd);
      if (!m) {
        fail('invalid-units', `Malformed mode/unit command "%${cmd}*%"`, atLine);
        return;
      }
      if (units !== null) {
        fail('invalid-units', 'Duplicate %MO% unit declaration', atLine);
        return;
      }
      units = m[1] === 'MM' ? 'mm' : 'in';
      return;
    }
    if (cmd.startsWith('AD')) {
      const m = /^ADD(\d+)([A-Z][A-Z0-9_.$-]*)(?:,(.*))?$/.exec(cmd);
      if (!m) {
        fail('invalid-aperture-definition', `Malformed aperture definition "%${cmd}*%"`, atLine);
        return;
      }
      const code = Number(m[1]);
      if (code < 10) {
        fail('invalid-aperture-definition', `Aperture code D${code} is reserved (must be >= 10)`, atLine);
        return;
      }
      if (code in apertures) {
        fail('invalid-aperture-definition', `Aperture D${code} is defined more than once`, atLine);
        return;
      }
      const name = m[2];
      const shape: GerberApertureShape =
        name === 'C' || name === 'R' || name === 'O' ? name : 'other';
      let params: number[] = [];
      if (m[3] !== undefined) {
        const parts = m[3].split('X');
        if (parts.some((p) => !NUMBER_RE.test(p))) {
          fail('invalid-aperture-definition', `Malformed aperture parameters in "%${cmd}*%"`, atLine);
          return;
        }
        params = parts.map(Number);
      }
      apertures[code] = { shape, params };
      return;
    }
    fail('unsupported-command', `Unsupported extended command "%${cmd}*%"`, atLine);
  };

  const handleBlock = (raw: string, atLine: number): void => {
    const trimmed = raw.trim();
    if (trimmed === '') return;
    // G04 comment: everything up to the block terminator is free text.
    if (/^G04/i.test(trimmed) || /^G4(?![0-9])/i.test(trimmed)) return;

    const compact = trimmed.replace(/\s+/g, '').toUpperCase();
    const gCodes: number[] = [];
    const dCodes: number[] = [];
    const mCodes: number[] = [];
    let xRaw: string | null = null;
    let yRaw: string | null = null;
    let hasIJ = false;
    let malformed = false;

    let rest = compact;
    while (rest.length > 0) {
      const w = WORD_RE.exec(rest);
      if (!w) {
        fail('invalid-block', `Malformed block "${trimmed}"`, atLine);
        malformed = true;
        break;
      }
      const letter = w[1];
      const value = w[2];
      rest = rest.slice(w[0].length);
      switch (letter) {
        case 'G':
          gCodes.push(Number(value));
          break;
        case 'D':
          dCodes.push(Number(value));
          break;
        case 'M':
          mCodes.push(Number(value));
          break;
        case 'X':
          if (xRaw !== null) malformed = true;
          xRaw = value;
          break;
        case 'Y':
          if (yRaw !== null) malformed = true;
          yRaw = value;
          break;
        case 'I':
        case 'J':
          hasIJ = true;
          break;
        default:
          fail('unsupported-command', `Unsupported word "${letter}${value}" in block "${trimmed}"`, atLine);
          malformed = true;
          break;
      }
    }
    if (malformed) {
      if (rest.length === 0) fail('invalid-block', `Malformed block "${trimmed}"`, atLine);
      return;
    }
    if (!gCodes.every(Number.isInteger) || !dCodes.every(Number.isInteger) || !mCodes.every(Number.isInteger)) {
      fail('invalid-block', `Non-integer G/D/M code in block "${trimmed}"`, atLine);
      return;
    }

    if (mCodes.length > 0) {
      for (const m of mCodes) {
        if (m === 2) seenM02 = true;
        else fail('unsupported-command', `Unsupported M-code M${m}`, atLine);
      }
      if (gCodes.length > 0 || dCodes.length > 0 || xRaw !== null || yRaw !== null) {
        fail('invalid-block', 'M02 must appear in its own block', atLine);
      }
      return;
    }

    let arcErrorThisBlock = false;
    for (const g of gCodes) {
      if (g === 1) {
        mode = 'linear';
      } else if (g === 2 || g === 3) {
        mode = 'arc';
        arcErrorThisBlock = true;
        fail('unsupported-arc', `Arc interpolation G0${g} is not supported`, atLine);
      } else if (g === 4) {
        // G04 handled above; a stray G4 alongside other words is ignored.
      } else {
        fail('unsupported-command', `Unsupported G-code G${g}`, atLine);
      }
    }

    if (dCodes.length > 1) {
      fail('invalid-block', `Multiple D-codes in block "${trimmed}"`, atLine);
      return;
    }
    const d = dCodes.length === 1 ? dCodes[0] : null;

    if (d !== null && d >= 10) {
      // Aperture select.
      if (xRaw !== null || yRaw !== null) {
        fail('invalid-block', `Coordinates are not allowed when selecting aperture D${d}`, atLine);
        return;
      }
      if (!(d in apertures)) {
        fail('unknown-aperture', `Aperture D${d} is selected but never defined`, atLine);
      }
      currentAperture = d;
      return;
    }
    if (d !== null && d !== 1 && d !== 2 && d !== 3) {
      fail('invalid-block', `Invalid D-code D${d}`, atLine);
      return;
    }

    const explicitOp = d;
    if (explicitOp !== null) lastOp = explicitOp;
    const op = explicitOp ?? lastOp;
    const hasCoords = xRaw !== null || yRaw !== null;
    if (!hasCoords && explicitOp === null) return; // e.g. a bare "G01*" block
    if (op === null) {
      fail('missing-operation', `Coordinate block "${trimmed}" has no D01/D02/D03 operation`, atLine);
      return;
    }
    if (hasIJ && mode !== 'arc') {
      fail('invalid-block', 'I/J offsets are only valid for arc interpolation (G02/G03)', atLine);
    }

    if (hasCoords) {
      if (format === null) {
        fail('missing-format', 'Coordinate encountered before any %FS% format specification', atLine);
        return;
      }
      if (units === null) {
        fail('missing-units', 'Coordinate encountered before any %MO% unit declaration', atLine);
        return;
      }
    }

    let targetX = curX;
    let targetY = curY;
    if (xRaw !== null && format !== null) {
      targetX = decodeCoord(xRaw, format.xInt, format.xDec, atLine);
      if (targetX === null) return;
    }
    if (yRaw !== null && format !== null) {
      targetY = decodeCoord(yRaw, format.yInt, format.yDec, atLine);
      if (targetY === null) return;
    }
    if (targetX === null || targetY === null) {
      fail('missing-coordinate', 'Axis omitted before any current point was established', atLine);
      return;
    }

    const startX = curX;
    const startY = curY;
    if (op === 2) {
      curX = targetX;
      curY = targetY;
    } else if (op === 1) {
      if (mode === 'arc') {
        if (!arcErrorThisBlock) {
          fail('unsupported-arc', 'Arc interpolation (modal G02/G03) is not supported', atLine);
        }
        curX = targetX;
        curY = targetY;
      } else if (startX === null || startY === null) {
        fail('invalid-sequence', 'D01 draw before any D02 move established a start point', atLine);
        curX = targetX;
        curY = targetY;
      } else if (currentAperture === null) {
        fail('no-aperture-selected', 'D01 draw with no aperture selected', atLine);
        curX = targetX;
        curY = targetY;
      } else {
        draws.push({ x1: startX, y1: startY, x2: targetX, y2: targetY, aperture: currentAperture });
        curX = targetX;
        curY = targetY;
      }
    } else {
      // op === 3, flash
      if (currentAperture === null) {
        fail('no-aperture-selected', 'D03 flash with no aperture selected', atLine);
      } else {
        flashes.push({ x: targetX, y: targetY, aperture: currentAperture });
      }
      curX = targetX;
      curY = targetY;
    }
  };

  let i = 0;
  let line = 1;
  while (i < src.length && !seenM02) {
    // Skip insignificant whitespace between blocks.
    while (i < src.length && /\s/.test(src[i])) {
      if (src[i] === '\n') line++;
      i++;
    }
    if (i >= src.length) break;
    const startLine = line;
    if (src[i] === '%') {
      const end = src.indexOf('%', i + 1);
      if (end === -1) {
        fail('invalid-extended-command', 'Unterminated extended command (missing closing %)', startLine);
        break;
      }
      const content = src.slice(i + 1, end);
      let partLine = startLine;
      for (const part of content.split('*')) {
        if (part.trim() !== '') handleExtended(part, partLine);
        partLine += countNewlines(part);
      }
      line += countNewlines(src.slice(i, end + 1));
      i = end + 1;
    } else {
      let j = i;
      while (j < src.length && src[j] !== '*' && src[j] !== '%') j++;
      const content = src.slice(i, j);
      const terminated = j < src.length && src[j] === '*';
      if (content.trim() !== '') handleBlock(content, startLine);
      const consumed = terminated ? j + 1 : j;
      line += countNewlines(src.slice(i, consumed));
      i = consumed === i ? i + 1 : consumed;
    }
  }

  if (!seenM02) {
    fail('missing-m02', 'File does not end with M02', Math.max(1, countNewlines(src) + 1));
  }

  let bounds: GerberBounds | null = null;
  const grow = (x: number, y: number): void => {
    if (bounds === null) {
      bounds = { minX: x, minY: y, maxX: x, maxY: y };
    } else {
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.maxY = Math.max(bounds.maxY, y);
    }
  };
  for (const d of draws) {
    grow(d.x1, d.y1);
    grow(d.x2, d.y2);
  }
  for (const f of flashes) grow(f.x, f.y);

  return {
    ok: errors.length === 0,
    errors,
    units,
    format,
    apertures,
    draws,
    flashes,
    bounds,
  };
}
