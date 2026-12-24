import { netAmountUsd } from './aml-net-amount';

describe('netAmountUsd', () => {
  it('subtracts the fee from the gross amount', () => {
    expect(netAmountUsd({ amountUsd: '10000', feeUsd: '100' }).toString()).toBe('9900');
  });
  it('is below the 10000 threshold when gross is at it but fee brings net under', () => {
    expect(netAmountUsd({ amountUsd: '10000', feeUsd: '0.01' }).gte(10000)).toBe(false);
  });
  it('treats missing fee as zero', () => {
    expect(netAmountUsd({ amountUsd: '10000', feeUsd: null }).gte(10000)).toBe(true);
  });
});
