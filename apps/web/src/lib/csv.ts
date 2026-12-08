/**
 * Escapes a value for inclusion in a CSV cell. Wraps in double quotes
 * and doubles any inner quotes when the value would otherwise break
 * the CSV grammar (contains a comma, quote, or newline).
 */
export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => unknown;
}

/**
 * Builds a CSV string from `rows` using the supplied column spec.
 * Output uses CRLF line terminators per RFC 4180 so Excel handles it
 * cleanly. No BOM — that's a renderer concern, not a data concern.
 */
export function toCsv<T>(rows: ReadonlyArray<T>, columns: ReadonlyArray<CsvColumn<T>>): string {
  const lines: string[] = [];
  lines.push(columns.map((c) => csvEscape(c.header)).join(','));
  for (const row of rows) {
    lines.push(columns.map((c) => csvEscape(c.value(row))).join(','));
  }
  return lines.join('\r\n');
}

/**
 * Triggers a browser download of `csv` as `filename`. No-op when the
 * runtime has no `document` (SSR / tests not exercising the DOM).
 */
export function downloadCsv(filename: string, csv: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
