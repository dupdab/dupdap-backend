/**
 * Disposable (throwaway) email domain blocklist (#1223).
 *
 * The static list below is always enforced. Additional domains can be added at
 * runtime through the admin endpoint and are kept in the cache service so they
 * survive across requests without a schema migration.
 */
export const DISPOSABLE_EMAIL_CACHE_KEY = 'auth:disposable-email-domains';

/** Common disposable / throwaway email providers. */
export const DEFAULT_DISPOSABLE_EMAIL_DOMAINS: readonly string[] = [
  '10minutemail.com',
  '20minutemail.com',
  '33mail.com',
  'anonbox.net',
  'burnermail.io',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.com',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mintemail.com',
  'mohmal.com',
  'sharklasers.com',
  'spam4.me',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempr.email',
  'throwawaymail.com',
  'trashmail.com',
  'yopmail.com',
];

/** Normalises an email address or domain to a lowercase domain. */
export function normalizeEmailDomain(input: string): string {
  const value = input.trim().toLowerCase();
  const at = value.lastIndexOf('@');
  const domain = at >= 0 ? value.slice(at + 1) : value;
  return domain.replace(/\.+$/, '');
}

/** True when the domain (or any parent domain) is in the blocklist. */
export function isDisposableDomain(domain: string, blocklist: readonly string[]): boolean {
  const normalized = normalizeEmailDomain(domain);
  if (!normalized) return false;
  return blocklist.some((blocked) => {
    const entry = normalizeEmailDomain(blocked);
    return entry.length > 0 && (normalized === entry || normalized.endsWith(`.${entry}`));
  });
}
