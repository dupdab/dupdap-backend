import { sumRefundedUsd } from './aml-refund-velocity';

describe('sumRefundedUsd', () => {
  it('sums structured refunds that individually stay under the threshold', () => {
    const total = sumRefundedUsd([{ refundAmountUsd: '4000' }, { refundAmountUsd: '4000' }, { refundAmountUsd: '2500.5' }, { refundAmountUsd: null }]);
    expect(total.toString()).toBe('10500.5');
    expect(total.gte(10000)).toBe(true);
  });
  it('is zero for no refunds', () => {
    expect(sumRefundedUsd([]).toString()).toBe('0');
  });
});
