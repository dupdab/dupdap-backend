import Big from 'big.js';

/** Sums refunded USD amounts (strings from the DB) for the rolling-window total. */
export function sumRefundedUsd(payments: Array<{ refundAmountUsd?: string | null }>): Big {
  return payments.reduce((acc, p) => acc.plus(new Big(p.refundAmountUsd ?? 0)), new Big(0));
}
