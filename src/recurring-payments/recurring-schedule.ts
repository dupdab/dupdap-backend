const DAY_MS = 24 * 60 * 60 * 1000;

export interface RecurringSchedule {
  /** Fixed number of days between charges. */
  intervalDays?: number | null;
  /** Calendar months between charges (mutually exclusive with intervalDays). */
  intervalMonths?: number | null;
  /** UTC day of month (1–31) monthly charges are anchored to. */
  anchorDay?: number | null;
}

/** Number of days in a UTC calendar month (monthIndex is 0-based). */
export function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Next charge time after `previous` (#1207). Every calculation is done in UTC,
 * so DST transitions in the server's local zone can never shift a run.
 *
 * - Day intervals add whole 24h UTC days.
 * - Month intervals keep the UTC time of day and land on the anchor day, or on
 *   the last day of the month when that month is shorter (e.g. the 31st runs
 *   on Feb 28/29, Apr 30, ...), returning to the anchor day afterwards.
 */
export function computeNextChargeAt(previous: Date, schedule: RecurringSchedule): Date {
  if (schedule.intervalMonths) {
    const anchorDay = schedule.anchorDay ?? previous.getUTCDate();
    const target = new Date(Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth() + schedule.intervalMonths, 1));
    const day = Math.min(anchorDay, daysInUtcMonth(target.getUTCFullYear(), target.getUTCMonth()));
    return new Date(
      Date.UTC(
        target.getUTCFullYear(),
        target.getUTCMonth(),
        day,
        previous.getUTCHours(),
        previous.getUTCMinutes(),
        previous.getUTCSeconds(),
        previous.getUTCMilliseconds(),
      ),
    );
  }
  if (!schedule.intervalDays || schedule.intervalDays < 1) {
    throw new Error('Recurring schedule needs intervalDays or intervalMonths');
  }
  return new Date(previous.getTime() + schedule.intervalDays * DAY_MS);
}
