/**
 * Documented names of the webhook events dispatched to merchants (#1209).
 * Use these constants instead of string literals so a dispatch can never drift
 * from the documented name (e.g. `payment.refund` vs `payment.refunded`).
 */
export const WebhookEvent = {
  PAYMENT_CREATED: 'payment.created',
  PAYMENT_CONFIRMED: 'payment.confirmed',
  PAYMENT_CANCELLED: 'payment.cancelled',
  PAYMENT_EXPIRED: 'payment.expired',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_REFUNDED: 'payment.refunded',
  PAYMENT_SETTLING: 'payment.settling',
  PAYMENT_SETTLED: 'payment.settled',
  PAYMENT_SETTLEMENT_REJECTED: 'payment.settlement_rejected',
  SETTLEMENT_INITIATED: 'settlement.initiated',
  SETTLEMENT_COMPLETED: 'settlement.completed',
} as const;

export type WebhookEventName = (typeof WebhookEvent)[keyof typeof WebhookEvent];

export const WEBHOOK_EVENT_NAMES: readonly WebhookEventName[] = Object.values(WebhookEvent);

/** Markdown list of the event names, for Swagger descriptions. */
export const WEBHOOK_EVENTS_DOC = WEBHOOK_EVENT_NAMES.map((name) => `\`${name}\``).join(', ');
