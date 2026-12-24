import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { PaymentStatus } from './entities/payment.entity';
import { SettlementStatus } from '../settlements/entities/settlement.entity';

describe('PaymentsService.cancel — in-progress settlement guard (#1202)', () => {
  let service: PaymentsService;
  let paymentsRepo: { findOne: jest.Mock; save: jest.Mock };
  let settlementsRepo: { findOne: jest.Mock };
  let webhooks: { dispatch: jest.Mock };

  const basePayment = {
    id: 'payment-1',
    merchantId: 'merchant-1',
    reference: 'PAY-1',
    status: PaymentStatus.PENDING,
    settlementId: null as string | null,
  };

  beforeEach(() => {
    paymentsRepo = { findOne: jest.fn(), save: jest.fn(async (p) => p) };
    settlementsRepo = { findOne: jest.fn() };
    webhooks = { dispatch: jest.fn() };
    const eventsRepo = { create: jest.fn((v) => v), save: jest.fn() };
    const dataSource = { getRepository: jest.fn(() => settlementsRepo) };

    service = new PaymentsService(
      paymentsRepo as any,
      eventsRepo as any,
      {} as any,
      webhooks as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      dataSource as any,
    );
  });

  it.each([SettlementStatus.PENDING, SettlementStatus.PROCESSING])(
    'returns 409 SETTLEMENT_IN_PROGRESS when the linked settlement is %s',
    async (settlementStatus) => {
      paymentsRepo.findOne.mockResolvedValue({ ...basePayment, settlementId: 'settlement-1' });
      settlementsRepo.findOne.mockResolvedValue({ id: 'settlement-1', status: settlementStatus });

      const error = await service.cancel('payment-1', 'merchant-1').catch((e) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getStatus()).toBe(409);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({ code: 'SETTLEMENT_IN_PROGRESS', settlementId: 'settlement-1' }),
      );
      expect(paymentsRepo.save).not.toHaveBeenCalled();
      expect(webhooks.dispatch).not.toHaveBeenCalled();
    },
  );

  it('rejects cancelling a SETTLING payment with its settlement in flight as 409, not 400', async () => {
    paymentsRepo.findOne.mockResolvedValue({
      ...basePayment,
      status: PaymentStatus.SETTLING,
      settlementId: 'settlement-2',
    });
    settlementsRepo.findOne.mockResolvedValue({ id: 'settlement-2', status: SettlementStatus.PROCESSING });

    await expect(service.cancel('payment-1', 'merchant-1')).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([SettlementStatus.COMPLETED, SettlementStatus.FAILED])(
    'does not block on a %s settlement',
    async (settlementStatus) => {
      paymentsRepo.findOne.mockResolvedValue({ ...basePayment, settlementId: 'settlement-3' });
      settlementsRepo.findOne.mockResolvedValue({ id: 'settlement-3', status: settlementStatus });

      const result = await service.cancel('payment-1', 'merchant-1');

      expect(result.status).toBe(PaymentStatus.CANCELLED);
    },
  );

  it('cancels a pending payment that has no settlement', async () => {
    paymentsRepo.findOne.mockResolvedValue({ ...basePayment });

    const result = await service.cancel('payment-1', 'merchant-1');

    expect(result.status).toBe(PaymentStatus.CANCELLED);
    expect(settlementsRepo.findOne).not.toHaveBeenCalled();
    expect(webhooks.dispatch).toHaveBeenCalledWith('merchant-1', 'payment.cancelled', expect.any(Object));
  });

  it('still rejects non-pending payments without a settlement', async () => {
    paymentsRepo.findOne.mockResolvedValue({ ...basePayment, status: PaymentStatus.CONFIRMED });

    await expect(service.cancel('payment-1', 'merchant-1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
