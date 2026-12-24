import { isBlockedAddress, loadBlockedAddresses, parseAddressList } from './aml-address-blocklist';

describe('aml address blocklist', () => {
  it('is empty by default', () => {
    expect(loadBlockedAddresses(() => undefined).size).toBe(0);
  });
  it('parses and normalises env list', () => {
    const set = loadBlockedAddresses((k) => (k === 'AML_BLOCKED_ADDRESSES' ? ' gtest1 ,GTEST2' : undefined));
    expect(isBlockedAddress(set, 'GTEST1')).toBe(true);
    expect(isBlockedAddress(set, ' gtest2 ')).toBe(true);
    expect(isBlockedAddress(set, 'GOTHER')).toBe(false);
  });
  it('ignores comments and blanks', () => {
    expect(parseAddressList('# c\n\nGA\nGB')).toEqual(['GA', 'GB']);
  });
  it('does not block empty addresses', () => {
    expect(isBlockedAddress(new Set(['']), '')).toBe(false);
  });
});
