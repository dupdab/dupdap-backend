import { BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DisputesService } from './disputes.service';
import { DisputeStatus } from './entities/payment-dispute.entity';
import { PaymentStatus } from './entities/payment.entity';

describe('DisputesService', () => {
  const payment = { id: 'payment-1', merchantId: 'merchant-1', customerEmail: 'buyer@example.com', status: PaymentStatus.SETTLED };
  let service: DisputesService;
  let disputeRepo: any;
  let paymentRepo: any;

  beforeEach(() => {
    disputeRepo = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => value),
      findOne: jest.fn(),
      find: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    paymentRepo = { findOne: jest.fn(async () => payment) };
    service = new DisputesService(disputeRepo, paymentRepo, { raise: jest.fn() } as any, { resumeAfterDisputeResolution: jest.fn() } as any);
  });

  it('opens a merchant dispute with the configured 48 hour SLA', async () => {
    disputeRepo.findOne.mockResolvedValue(null);
    const before = Date.now();
    const result = await service.raise(payment.id, payment.merchantId, undefined, 'Payment not received');
    expect(result.status).toBe(DisputeStatus.OPEN);
    expect(result.slaDeadline.getTime()).toBeGreaterThanOrEqual(before + 47 * 60 * 60 * 1000);
    expect(result.slaDeadline.getTime()).toBeLessThanOrEqual(Date.now() + 49 * 60 * 60 * 1000);
  });

  it('allows a customer who matches the payment email to raise a dispute', async () => {
    disputeRepo.findOne.mockResolvedValue(null);
    await service.raise(payment.id, undefined, payment.customerEmail, 'Charged twice');
    expect(disputeRepo.create).toHaveBeenCalledWith(expect.objectContaining({ raisedBy: payment.customerEmail }));
  });

  it('does not reveal payments to a non-owner customer', async () => {
    paymentRepo.findOne.mockResolvedValue({ ...payment, customerEmail: 'different@example.com' });
    await expect(service.raise(payment.id, undefined, 'buyer@example.com', 'Dispute')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects duplicate open disputes and empty reasons', async () => {
    disputeRepo.findOne.mockResolvedValue({ id: 'existing' });
    await expect(service.raise(payment.id, payment.merchantId, undefined, 'duplicate')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.raise(payment.id, payment.merchantId, undefined, '  ')).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('resolution emails (#1208)', () => {
    it('emails both the merchant and the customer with the outcome, refund amount and reference', async () => {
      const email = { queue: jest.fn().mockResolvedValue(undefined) };
      const settlements = { resumeAfterDisputeResolution: jest.fn() };
      const withEmail = new DisputesService(disputeRepo, paymentRepo, { raise: jest.fn() } as any, settlements as any, email as any);
      disputeRepo.findOne.mockResolvedValue({ id: 'dispute-1', paymentId: payment.id, status: DisputeStatus.OPEN });
      paymentRepo.findOne.mockResolvedValue({
        ...payment,
        reference: 'PAY-123',
        refundAmountUsd: '25.000000',
        merchant: { email: 'merchant@example.com', businessName: 'Acme' },
      });

      await withEmail.review('dispute-1', 'admin-1', DisputeStatus.RESOLVED, 'Refunded in full');

      expect(email.queue).toHaveBeenCalledTimes(2);
      const recipients = email.queue.mock.calls.map(([to]) => to);
      expect(recipients).toEqual(['merchant@example.com', 'buyer@example.com']);
      for (const [, template, data] of email.queue.mock.calls) {
        expect(template).toBe('dispute-resolved');
        expect(data).toEqual(
          expect.objectContaining({ outcome: 'Refunded in full', refundAmountUsd: '25.000000', reference: 'PAY-123' }),
        );
      }
      expect(email.queue.mock.calls[1][2]).toEqual(expect.objectContaining({ audience: 'customer' }));
    });

    it('still resolves the dispute when an email fails', async () => {
      const email = { queue: jest.fn().mockRejectedValue(new Error('smtp down')) };
      const withEmail = new DisputesService(disputeRepo, paymentRepo, { raise: jest.fn() } as any, { resumeAfterDisputeResolution: jest.fn() } as any, email as any);
      disputeRepo.findOne.mockResolvedValue({ id: 'dispute-1', paymentId: payment.id, status: DisputeStatus.OPEN });
      paymentRepo.findOne.mockResolvedValue({ ...payment, reference: 'PAY-123', merchant: { email: 'merchant@example.com' } });

      await expect(withEmail.review('dispute-1', 'admin-1', DisputeStatus.RESOLVED, 'Upheld')).resolves.toEqual(
        expect.objectContaining({ status: DisputeStatus.RESOLVED }),
      );
    });

    it('does not email anyone for non-resolution status changes', async () => {
      const email = { queue: jest.fn() };
      const withEmail = new DisputesService(disputeRepo, paymentRepo, { raise: jest.fn() } as any, { resumeAfterDisputeResolution: jest.fn() } as any, email as any);
      disputeRepo.findOne.mockResolvedValue({ id: 'dispute-1', paymentId: payment.id, status: DisputeStatus.OPEN });

      await withEmail.review('dispute-1', 'admin-1', DisputeStatus.UNDER_REVIEW);

      expect(email.queue).not.toHaveBeenCalled();
    });
  });

  describe('payment status guard (#1204)', () => {
    it.each([PaymentStatus.SETTLED, PaymentStatus.PARTIALLY_REFUNDED])('allows a dispute on a %s payment', async (status) => {
      paymentRepo.findOne.mockResolvedValue({ ...payment, status });
      disputeRepo.findOne.mockResolvedValue(null);
      await expect(service.raise(payment.id, payment.merchantId, undefined, 'Not received')).resolves.toEqual(
        expect.objectContaining({ status: DisputeStatus.OPEN }),
      );
    });

    const invalidStatuses = Object.values(PaymentStatus).filter(
      (status) => status !== PaymentStatus.SETTLED && status !== PaymentStatus.PARTIALLY_REFUNDED,
    );

    it.each(invalidStatuses)('rejects a dispute on a %s payment with 422 DISPUTE_INVALID_STATUS', async (status) => {
      paymentRepo.findOne.mockResolvedValue({ ...payment, status });
      disputeRepo.findOne.mockResolvedValue(null);

      const error = await service.raise(payment.id, payment.merchantId, undefined, 'Not received').catch((e) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getStatus()).toBe(422);
      expect(error.getResponse()).toEqual(expect.objectContaining({ code: 'DISPUTE_INVALID_STATUS' }));
      expect(disputeRepo.save).not.toHaveBeenCalled();
    });
  });
    });
  });
});
