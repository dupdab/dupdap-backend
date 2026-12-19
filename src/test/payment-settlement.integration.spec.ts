import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { EntityManager } from 'typeorm';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { PaymentEvent } from '../payments/entities/payment-event.entity';
import { PaymentsService } from '../payments/payments.service';
import { Settlement, SettlementStatus } from '../settlements/entities/settlement.entity';
import { SettlementsService } from '../settlements/settlements.service';

describe('Payment-settlement integration', () => {
  it('creates, confirms, settles and notifies for a payment', async () => {
    const merchantId = 'merchant-1';
    const partnerSecret = 'test-partner-secret';
    const payments = new Map<string, Payment>();
    const settlements = new Map<string, Settlement>();

    const paymentRepository = {
      create: jest.fn((input: Partial<Payment>) => input as Payment),
      save: jest.fn(async (payment: Payment) => {
        payments.set(payment.id, payment);
        if (payment.settlement) {
          payment.settlementId = payment.settlement.id;
          payment.settlement.payments = [payment];
        }
        return payment;
      }),
      findOne: jest.fn(
        async ({ where }: { where: { id: string } }) => payments.get(where.id) ?? null,
      ),
    };

    const settlementRepository = {
      create: jest.fn((input: Partial<Settlement>) => input as Settlement),
      save: jest.fn(async (settlement: Settlement) => {
        settlement.id ??= 'settlement-1';
        settlements.set(settlement.id, settlement);
        return settlement;
      }),
      findOne: jest.fn(
        async ({ where }: { where: { id: string } }) => settlements.get(where.id) ?? null,
      ),
    };

    const eventsRepository = {
      create: jest.fn((input: Partial<PaymentEvent>) => input),
      save: jest.fn(async (event: Partial<PaymentEvent>) => event),
    };
    const webhooks = { dispatch: jest.fn().mockResolvedValue(undefined) };
    const stellar = {
      getDepositAddress: jest.fn().mockReturnValue('GTESTDEPOSIT'),
      generateMemo: jest.fn().mockReturnValue('PAYMENTMEMO'),
      invokeContract: jest.fn().mockResolvedValue('stellar-settlement-tx'),
    };
    const escrow = {
      createPayment: jest.fn().mockReturnValue({ expiryLedger: 1234 }),
      confirm: jest.fn().mockResolvedValue(undefined),
    };
    const analytics = { clearCacheForMerchant: jest.fn() };
    const aml = { checkAndFlag: jest.fn().mockResolvedValue(undefined) };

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
      undefined,
      aml as any,
    );

    const settlementService = new SettlementsService(
      settlementRepository as any,
      paymentRepository as any,
      undefined,
      { add: jest.fn().mockResolvedValue(undefined) } as any,
      new ConfigService({ PARTNER_WEBHOOK_SECRET: partnerSecret }),
      webhooks as any,
      { raise: jest.fn().mockResolvedValue(undefined) } as any,
      analytics as any,
      { sendSettlementStatusEmail: jest.fn() } as any,
      { findOne: jest.fn() } as any,
      { isEnabled: jest.fn().mockResolvedValue(false) } as any,
      stellar as any,
      {} as any,
      { settlement: { maxAttempts: 3, delaysMs: [] } } as any,
    );

    const manager = {
      getRepository: (entity: typeof Payment | typeof Settlement) =>
        entity === Settlement ? settlementRepository : paymentRepository,
    } as unknown as EntityManager;

    const payment = await paymentsService.create(merchantId, {
      amountUsd: 100,
      description: 'Payment settlement integration',
    });
    expect(payment.status).toBe(PaymentStatus.PENDING);

    await paymentsService.confirmPayment(payment.id, 'GTESTCUSTOMER', 'stellar-payment-tx');
    expect(payment.status).toBe(PaymentStatus.CONFIRMED);
    expect(escrow.confirm).toHaveBeenCalledWith(payment.id, 'GTESTCUSTOMER');

    const settlement = await settlementService.initiateSettlement(payment, manager);
    expect(payment.status).toBe(PaymentStatus.SETTLING);
    expect(settlement.status).toBe(SettlementStatus.PENDING);

    const partnerApi = {
      completeSettlement: jest.fn(async (settlementId: string) => {
        const payload = { reference: settlementId, status: 'success' as const };
        const rawBody = Buffer.from(JSON.stringify(payload));
        const signature = createHmac('sha256', partnerSecret).update(rawBody).digest('hex');
        return settlementService.handlePartnerCallback(payload, signature, rawBody);
      }),
    };

    await partnerApi.completeSettlement(settlement.id);

    expect(payment.status).toBe(PaymentStatus.SETTLED);
    expect(partnerApi.completeSettlement).toHaveBeenCalledWith(settlement.id);
    expect(settlement.status).toBe(SettlementStatus.COMPLETED);
    expect(stellar.invokeContract).toHaveBeenCalledWith('settle', [payment.id, settlement.id]);
    expect(webhooks.dispatch.mock.calls.map(([, event]) => event)).toEqual([
      'payment.created',
      'payment.confirmed',
      'settlement.initiated',
      'payment.settled',
    ]);
  });
});
