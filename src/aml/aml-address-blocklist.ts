import { readFileSync } from 'fs';

export const SANCTIONED_ADDRESS_CODE = 'SANCTIONED_ADDRESS';

export function normalizeAddress(address: string | null | undefined): string {
  return (address ?? '').trim().toUpperCase();
}

/** Parses comma/newline separated addresses; '#' starts a comment line. */
export function parseAddressList(raw: string | undefined | null): string[] {
  return (raw ?? '')
    .split(/[\n,]/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map(normalizeAddress);
}

/** Loads blocked addresses from AML_BLOCKED_ADDRESSES and AML_BLOCKED_ADDRESSES_FILE. Empty by default. */
export function loadBlockedAddresses(get: (key: string) => string | undefined): Set<string> {
  const set = new Set(parseAddressList(get('AML_BLOCKED_ADDRESSES')));
  const file = get('AML_BLOCKED_ADDRESSES_FILE');
  if (file) {
    try {
      parseAddressList(readFileSync(file, 'utf8')).forEach((a) => set.add(a));
    } catch {
      // unreadable file: fall back to env list only
    }
  }
  return set;
}

export function isBlockedAddress(blocked: Set<string>, address: string | null | undefined): boolean {
  const n = normalizeAddress(address);
  return n.length > 0 && blocked.has(n);
}
