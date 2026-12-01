/**
 * Hand-written RFC 4180-style CSV parser.
 *
 * Handles: quoted fields, `""` quote escapes, embedded commas/semicolons
 * and newlines inside quotes, CRLF / LF / CR line endings, and a leading
 * UTF-8 BOM. No regex-split shortcuts.
 */

export type CsvDelimiter = ',' | ';';

export interface CsvRow {
  /** 1-based line number where the row starts in the source text. */
  line: number;
  cells: string[];
}

export interface CsvIssue {
  code: 'unterminated-quote' | 'content-after-quote';
  message: string;
  line: number;
}

export interface ParsedCsv {
  delimiter: CsvDelimiter;
  rows: CsvRow[];
  /** Structural CSV problems. Non-empty means rows cannot be trusted. */
  issues: CsvIssue[];
}

/** Count occurrences of `ch` in `text` that are outside double quotes. */
function countOutsideQuotes(text: string, ch: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && c === ch) {
      count += 1;
    }
  }
  return count;
}

/**
 * Auto-detect comma vs semicolon from the first non-blank (header) line,
 * ignoring delimiters that sit inside quoted fields. Semicolon wins only
 * when it strictly outnumbers commas; ties default to comma.
 */
export function firstNonBlankLine(text: string): string {
  const normalized = text.replace(/^\uFEFF/, '');
  for (const line of normalized.split(/\r\n|\r|\n/)) {
    if (line.trim() !== '') return line;
  }
  return '';
}

export function detectDelimiter(text: string): CsvDelimiter {
  const firstLine = firstNonBlankLine(text);
  const semis = countOutsideQuotes(firstLine, ';');
  const commas = countOutsideQuotes(firstLine, ',');
  return semis > commas ? ';' : ',';
}

/**
 * Parse CSV text into rows of cells. Trailing empty line(s) at EOF do not
 * produce rows. A field is only treated as quoted when its first character
 * is `"`; inside quotes, `""` is an escaped quote.
 */
export function parseCsv(text: string, delimiter?: CsvDelimiter): ParsedCsv {
  const delim = delimiter ?? detectDelimiter(text);
  const src = text.replace(/^\uFEFF/, '');
  const rows: CsvRow[] = [];
  const issues: CsvIssue[] = [];

  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;
  let quoteClosed = false;
  let line = 1;
  let rowStartLine = 1;

  const endField = (): void => {
    cells.push(field);
    field = '';
    fieldStarted = false;
    quoteClosed = false;
  };

  const endRow = (): void => {
    endField();
    rows.push({ line: rowStartLine, cells });
    cells = [];
  };

  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];

    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        field += c;
        if (c === '\n') line += 1;
      }
      continue;
    }

    if (quoteClosed && c !== delim && c !== '\r' && c !== '\n') {
      issues.push({
        code: 'content-after-quote',
        message: `Unexpected content after closing quote on line ${line}; field cannot be trusted.`,
        line,
      });
      quoteClosed = false;
    }

    if (c === '"' && !fieldStarted && field === '') {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }
    if (c === delim) {
      endField();
      continue;
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      endRow();
      line += 1;
      rowStartLine = line;
      continue;
    }
    field += c;
    fieldStarted = true;
  }

  if (inQuotes) {
    issues.push({
      code: 'unterminated-quote',
      message: `Quoted field starting on line ${rowStartLine} is never closed; rows cannot be trusted.`,
      line: rowStartLine,
    });
  }

  // Final row without a terminating newline.
  if (fieldStarted || field !== '' || cells.length > 0) {
    endRow();
  }

  // Drop leading/trailing rows that are entirely empty (blank lines).
  while (rows.length > 0 && rows[0].cells.length === 1 && rows[0].cells[0] === '') rows.shift();
  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.cells.length === 1 && last.cells[0] === '') rows.pop();
    else break;
  }

  return { delimiter: delim, rows, issues };
}

/** Normalize a header cell for case/separator-insensitive matching. Parenthesised qualifiers such as "(mm)" are ignored. */
export function normalizeHeader(cell: string): string {
  return cell
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s_.\-/()]+/g, '');
}

/** Canonical fields whose alias matches more than one header column. */
export function findDuplicateHeaders(
  headerCells: string[],
  aliases: Readonly<Record<string, readonly string[]>>,
): string[] {
  const normalized = headerCells.map(normalizeHeader);
  const duplicates: string[] = [];
  for (const [field, names] of Object.entries(aliases)) {
    if (normalized.filter((h) => names.includes(h)).length > 1) duplicates.push(field);
  }
  return duplicates;
}

/**
 * Map canonical field names to column indexes using header aliases.
 * Returns the column index for each alias group, or -1 when absent.
 */
export function mapHeaders(
  headerCells: string[],
  aliases: Readonly<Record<string, readonly string[]>>,
): Record<string, number> {
  const normalized = headerCells.map(normalizeHeader);
  const result: Record<string, number> = {};
  for (const [field, names] of Object.entries(aliases)) {
    result[field] = normalized.findIndex((h) => names.includes(h));
  }
  return result;
}

/** True when every cell in the row is empty/whitespace. */
export function isBlankRow(cells: string[]): boolean {
  return cells.every((c) => c.trim() === '');
}

export function cellAt(cells: string[], index: number): string | null {
  if (index < 0 || index >= cells.length) return null;
  const v = cells[index].trim();
  return v === '' ? null : v;
}
