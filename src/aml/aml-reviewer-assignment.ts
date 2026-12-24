export function parseList(raw: string | undefined | null): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Round-robin pick: `counter` is the number of flags created so far. */
export function pickReviewer(reviewers: string[], counter: number): string | null {
  if (!reviewers.length) return null;
  return reviewers[Math.abs(counter) % reviewers.length];
}

/** Age bucket for dashboard indicators. */
export function flagAgeBucket(createdAt: Date, now = new Date()): 'fresh' | 'aging' | 'stale' {
  const hours = (now.getTime() - createdAt.getTime()) / 3_600_000;
  return hours >= 48 ? 'stale' : hours >= 24 ? 'aging' : 'fresh';
}
