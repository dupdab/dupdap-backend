import { CsvHeaderTooLongError, parseCsv, sanitizeCsvHeaders } from './payment-import.csv';

describe('parseCsv', () => {
  it('parses quoted commas, escaped quotes, and embedded newlines', () => {
    expect(parseCsv('amount,description\n12,"Order, ""A"""\n13,"line one\nline two"')).toEqual([
      ['amount', 'description'],
      ['12', 'Order, "A"'],
      ['13', 'line one\nline two'],
    ]);
  });

  it('rejects an unclosed quoted field', () => {
    expect(() => parseCsv('amount,description\n12,"unfinished')).toThrow('unclosed quoted field');
  });
});

describe('sanitizeCsvHeaders (#1206)', () => {
  it('strips leading formula characters from headers', () => {
    expect(sanitizeCsvHeaders(['=HYPERLINK("http://evil")', '+amount', '-reference', '@SUM(A1)', 'description'])).toEqual([
      'HYPERLINK("http://evil")',
      'amount',
      'reference',
      'SUM(A1)',
      'description',
    ]);
  });

  it('strips repeated prefixes and control characters used for log forging', () => {
    expect(sanitizeCsvHeaders(['==+@cmd', 'amount\r\nFAKE LOG LINE'])).toEqual(['cmd', 'amountFAKE LOG LINE']);
  });

  it('keeps the formula-injected amount column usable after sanitising', () => {
    const [header] = parseCsv('=amount,reference\n10,REF-1');
    expect(sanitizeCsvHeaders(header)).toEqual(['amount', 'reference']);
  });

  it('rejects a header longer than 100 characters', () => {
    expect(() => sanitizeCsvHeaders(['amount', 'x'.repeat(101)])).toThrow(CsvHeaderTooLongError);
    expect(() => sanitizeCsvHeaders(['amount', 'x'.repeat(101)])).toThrow('column 2 exceeds 100 characters');
    expect(sanitizeCsvHeaders(['y'.repeat(100)])).toEqual(['y'.repeat(100)]);
  });
});
