import { computeNextChargeAt, daysInUtcMonth } from './recurring-schedule';

const utc = (iso: string) => new Date(iso);

describe('computeNextChargeAt (#1207)', () => {
  describe('monthly schedules anchored to the 31st', () => {
    const schedule = { intervalMonths: 1, anchorDay: 31 };

    it('runs on Feb 28 in a common year', () => {
      expect(computeNextChargeAt(utc('2027-01-31T09:00:00Z'), schedule).toISOString()).toBe('2027-02-28T09:00:00.000Z');
    });

    it('runs on Feb 29 in a leap year', () => {
      expect(computeNextChargeAt(utc('2028-01-31T09:00:00Z'), schedule).toISOString()).toBe('2028-02-29T09:00:00.000Z');
    });

    it('returns to the 31st after a short month instead of drifting to the 28th', () => {
      const feb = computeNextChargeAt(utc('2027-01-31T09:00:00Z'), schedule);
      expect(computeNextChargeAt(feb, schedule).toISOString()).toBe('2027-03-31T09:00:00.000Z');
    });

    it('uses the last day of 30-day months and never skips a month', () => {
      const runs: string[] = [];
      let at = utc('2027-01-31T09:00:00Z');
      for (let i = 0; i < 12; i++) {
        at = computeNextChargeAt(at, schedule);
        runs.push(at.toISOString().slice(0, 10));
      }
      expect(runs).toEqual([
        '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31',
        '2027-08-31', '2027-09-30', '2027-10-31', '2027-11-30', '2027-12-31', '2028-01-31',
      ]);
    });

    it('rolls over the year end', () => {
      expect(computeNextChargeAt(utc('2027-12-31T23:30:00Z'), schedule).toISOString()).toBe('2028-01-31T23:30:00.000Z');
    });
  });

  describe('DST spring-forward', () => {
    // US clocks spring forward on 2027-03-14; EU on 2027-03-28. UTC has no DST.
    it('keeps a daily charge at the same UTC time across the transition', () => {
      const next = computeNextChargeAt(utc('2027-03-13T10:00:00Z'), { intervalDays: 1 });
      expect(next.toISOString()).toBe('2027-03-14T10:00:00.000Z');
      expect(next.getTime() - utc('2027-03-13T10:00:00Z').getTime()).toBe(24 * 60 * 60 * 1000);
    });

    it('keeps a monthly charge at the same UTC time across the transition', () => {
      expect(computeNextChargeAt(utc('2027-02-28T01:30:00Z'), { intervalMonths: 1, anchorDay: 28 }).toISOString()).toBe(
        '2027-03-28T01:30:00.000Z',
      );
    });
  });

  it('adds whole UTC days for day-based schedules', () => {
    expect(computeNextChargeAt(utc('2027-01-31T09:00:00Z'), { intervalDays: 30 }).toISOString()).toBe(
      '2027-03-02T09:00:00.000Z',
    );
  });

  it('rejects a schedule with no interval', () => {
    expect(() => computeNextChargeAt(utc('2027-01-01T00:00:00Z'), {})).toThrow();
  });

  it('knows the length of February', () => {
    expect(daysInUtcMonth(2027, 1)).toBe(28);
    expect(daysInUtcMonth(2028, 1)).toBe(29);
  });
});
