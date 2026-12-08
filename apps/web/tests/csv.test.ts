import { describe, expect, it } from 'vitest';
import { csvEscape, toCsv, type CsvColumn } from '../src/lib/csv';

describe('csvEscape', () => {
  it('returns plain strings unchanged', () => {
    expect(csvEscape('hello')).toBe('hello');
    expect(csvEscape(42)).toBe('42');
  });
  it('wraps and doubles quotes for values containing commas, quotes, or newlines', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('a "b"')).toBe('"a ""b"""');
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
  });
  it('treats null/undefined as empty', () => {
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(undefined)).toBe('');
  });
});

interface Row {
  name: string;
  cost: number;
  notes: string;
}

describe('toCsv', () => {
  const cols: CsvColumn<Row>[] = [
    { header: 'Name', value: (r) => r.name },
    { header: 'Cost', value: (r) => r.cost },
    { header: 'Notes', value: (r) => r.notes },
  ];

  it('emits a header row + each data row joined by CRLF', () => {
    const rows: Row[] = [
      { name: 'A', cost: 100, notes: 'ok' },
      { name: 'B', cost: 200, notes: '' },
    ];
    expect(toCsv(rows, cols)).toBe('Name,Cost,Notes\r\nA,100,ok\r\nB,200,');
  });

  it('escapes problematic cells in data rows', () => {
    const rows: Row[] = [{ name: 'Hi, there', cost: 7, notes: 'a "b"' }];
    expect(toCsv(rows, cols)).toBe('Name,Cost,Notes\r\n"Hi, there",7,"a ""b"""');
  });

  it('returns just the header line for an empty row set', () => {
    expect(toCsv<Row>([], cols)).toBe('Name,Cost,Notes');
  });
});
