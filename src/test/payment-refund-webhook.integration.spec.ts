import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { PaymentEvent } from '../payments/entities/payment-event.entity';
import { PaymentsService } from '../payments/payments.service';
import { WEBHOOK_EVENT_NAMES, WebhookEvent } from '../webhooks/webhook-events';

/** #1209: the refund action must dispatch the documented `payment.refunded` event. */
describe('Payment refund webhook integration', () => {
  it('creates, confirms and refunds a payment, dispatching payment.refunded', async () => {
    const merchantId = 'merchant-1';
    const payments = new Map<string, Payment>();

    const paymentRepository = {
      create: jest.fn((input: Partial<Payment>) => input as Payment),
      save: jest.fn(async (payment: Payment) => {
        payments.set(payment.id, payment);
        return payment;
      }),
      findOne: jest.fn(async ({ where }: { where: { id: string } }) => payments.get(where.id) ?? null),
    };
    const eventsRepository = {
      create: jest.fn((input: Partial<PaymentEvent>) => input),
      save: jest.fn(async (event: Partial<PaymentEvent>) => event),
    };
    const webhooks = { dispatch: jest.fn().mockResolvedValue(undefined) };
    const stellar = {
      getDepositAddress: jest.fn().mockReturnValue('GTESTDEPOSIT'),
      generateMemo: jest.fn().mockReturnValue('PAYMENTMEMO'),
    };
    const escrow = {
      createPayment: jest.fn().mockReturnValue({ expiryLedger: 1234 }),
      confirm: jest.fn().mockResolvedValue(undefined),
      refund: jest.fn().mockResolvedValue(undefined),
    };
    const analytics = { clearCacheForMerchant: jest.fn() };

    const paymentsService = new PaymentsService(
      paymentRepository as any,
      eventsRepository as any,
      stellar as any,
      webhooks as any,
      { notifyMerchant: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue({ paymentConfirmedEmailEnabled: false }) } as any,
      escrow as any,
      analytics as any,
      {} as any,
    );

    const payment = await paymentsService.create(merchantId, { amountUsd: 40, description: 'Refund integration' });
    await paymentsService.confirmPayment(payment.id, 'GTESTCUSTOMER', 'stellar-payment-tx');
    const refunded = await paymentsService.refund(merchantId, payment.id, { reason: 'Customer request' });

    expect(refunded.status).toBe(PaymentStatus.REFUNDED);
    expect(escrow.refund).toHaveBeenCalledWith(payment.id, 'GTESTCUSTOMER');

    const events = webhooks.dispatch.mock.calls.map(([, event]) => event);
    expect(events).toEqual(['payment.created', 'payment.confirmed', 'payment.refunded']);
    expect(events).not.toContain('payment.refund');
    expect(webhooks.dispatch).toHaveBeenLastCalledWith(
      merchantId,
      WebhookEvent.PAYMENT_REFUNDED,
      expect.objectContaining({ paymentId: payment.id, status: PaymentStatus.REFUNDED, totalRefundedUsd: '40.000000' }),
    );
    // Every dispatched name is part of the documented (Swagger) event list.
    for (const event of events) expect(WEBHOOK_EVENT_NAMES).toContain(event);
  });
});
