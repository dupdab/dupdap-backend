/** Parses RFC-4180-style quoted fields, including escaped quotes and embedded commas/newlines. */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field');
  if (field.length || row.length) {
    row.push(field);
    if (row.some((value) => value.length > 0)) rows.push(row);
  }
  return rows;
}

/** Longest column header accepted in an imported CSV (#1206). */
export const MAX_CSV_HEADER_LENGTH = 100;

/** Leading characters spreadsheets treat as the start of a formula. */
const FORMULA_PREFIX = /^[=+\-@]+/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export class CsvHeaderTooLongError extends Error {
  constructor(readonly column: number) {
    super(`CSV header in column ${column} exceeds ${MAX_CSV_HEADER_LENGTH} characters`);
    this.name = 'CsvHeaderTooLongError';
  }
}

/**
 * Makes CSV column headers safe to use in lookups, log messages and error
 * responses (#1206): rejects any header longer than 100 characters, strips
 * leading formula characters (=, +, -, @) and control characters that could
 * forge log lines.
 */
export function sanitizeCsvHeaders(headers: string[]): string[] {
  return headers.map((raw, index) => {
    if (raw.length > MAX_CSV_HEADER_LENGTH) throw new CsvHeaderTooLongError(index + 1);
    return raw.replace(CONTROL_CHARS, '').trim().replace(FORMULA_PREFIX, '').trim();
  });
}
