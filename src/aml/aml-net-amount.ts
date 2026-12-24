import Big from 'big.js';

/** Net amount (gross minus fee) used for the AML high-value threshold check. */
export function netAmountUsd(payment: { amountUsd: string | number; feeUsd?: string | number | null }): Big {
  const net = new Big(payment.amountUsd).minus(new Big(payment.feeUsd ?? 0));
  return net.lt(0) ? new Big(0) : net;
}
