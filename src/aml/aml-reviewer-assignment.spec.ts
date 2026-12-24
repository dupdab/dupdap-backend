import { flagAgeBucket, parseList, pickReviewer } from './aml-reviewer-assignment';

describe('aml reviewer assignment', () => {
  it('round-robins reviewers', () => {
    const r = parseList('a, b ,c');
    expect([0, 1, 2, 3].map((i) => pickReviewer(r, i))).toEqual(['a', 'b', 'c', 'a']);
  });
  it('returns null with no reviewers', () => {
    expect(pickReviewer([], 5)).toBeNull();
  });
  it('buckets by age', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    expect(flagAgeBucket(new Date('2026-01-09T12:00:00Z'), now)).toBe('fresh');
    expect(flagAgeBucket(new Date('2026-01-08T20:00:00Z'), now)).toBe('aging');
    expect(flagAgeBucket(new Date('2026-01-07T00:00:00Z'), now)).toBe('stale');
  });
});
