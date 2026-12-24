# AML module

## High-value threshold uses the fee-adjusted (net) amount

`HIGH_VALUE` flags compare `amountUsd - feeUsd` (see `aml-net-amount.ts`) against
`HIGH_VALUE_THRESHOLD_USD`, because the net amount is what actually transfers to the
merchant. The gross amount is still recorded in flag metadata (`amountUsd`) next to `netAmountUsd`.

## Address blocklist

Blocked Stellar addresses come from `AML_BLOCKED_ADDRESSES` (comma separated) and/or the file
named by `AML_BLOCKED_ADDRESSES_FILE` (one address per line, `#` comments allowed). Default is empty.
Addresses are trimmed and upper-cased before comparison. Matching payments are rejected with
`code: 'SANCTIONED_ADDRESS'`. No list is shipped with the repo.

## Flag assignment and escalation

`AML_REVIEWERS` (comma separated ids/emails) is used round-robin to set `assignedTo` on new flags.
When an overdue flag is escalated, `escalatedAt` is set and `assignedTo` becomes `AML_SUPERVISOR`
(if configured).

## Refunds

Refunds are checked by `AmlService.checkRefund`: refunded amounts for the same customer wallet
within the rolling 24h window are summed and flagged as `HIGH_VELOCITY` at the high-value threshold.
