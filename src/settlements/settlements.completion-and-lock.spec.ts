import { createHmac } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { getMetadataArgsStorage } from 'typeorm';
import { Settlement, SettlementStatus } from './entities/settlement.entity';
import { PaymentStatus } from '../payments/entities/payment.entity';
import {
  SETTLEMENT_LOCK_TTL_MS,
  SettlementLockUnavailableError,
  SettlementsService,
  settlementLockKey,
} from './settlements.service';

const SECRET = 'partner-secret';

function makeService(overrides: { cache?: any } = {}) {
  const settlements = new Map<string, any>();
  const settlementsRepo = {
    create: jest.fn((input) => ({ id: 'settlement-1', ...input })),
    save: jest.fn(async (s: any) => {
      settlements.set(s.id, s);
      return s;
    }),
    findOne: jest.fn(async ({ where }: any) => settlements.get(where.id) ?? null),
  };
  const paymentsRepo = { save: jest.fn(async (p: any) => p), createQueryBuilder: jest.fn() };
  const webhooks = { dispatch: jest.fn().mockResolvedValue(undefined) };
  const merchants = { findOne: jest.fn().mockResolvedValue({ email: null }) };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const service = new SettlementsService(
    settlementsRepo as any,
    paymentsRepo as any,
    undefined,
    queue as any,
    new ConfigService({ PARTNER_WEBHOOK_SECRET: SECRET }),
    webhooks as any,
    { raise: jest.fn() } as any,
    { clearCacheForMerchant: jest.fn() } as any,
    { sendSettlementStatusEmail: jest.fn() } as any,
    merchants as any,
    { isEnabled: jest.fn().mockResolvedValue(false) } as any,
    { invokeContract: jest.fn().mockResolvedValue('tx') } as any,
    {} as any,
    { settlement: { maxAttempts: 3, delaysMs: [] } } as any,
    undefined,
    overrides.cache,
  );
  // The partner HTTP call is outside these tests.
  (service as any).executeFiatTransfer = jest.fn().mockResolvedValue(undefined);
  return { service, settlements, settlementsRepo, paymentsRepo, queue };
}

describe('Settlement completedAt (#1214)', () => {
  it('sets completedAt when the partner callback marks the settlement complete', async () => {
    const { service, settlements } = makeService();
    const payment = { id: 'p1', amountUsd: '10', status: PaymentStatus.SETTLING };
    settlements.set('settlement-1', {
      id: 'settlement-1',
      merchantId: 'm1',
      status: SettlementStatus.PROCESSING,
      payments: [payment],
      completedAt: null,
    });
    const payload = { reference: 'settlement-1', status: 'success' as const };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac('sha256', SECRET).update(rawBody).digest('hex');

    const before = Date.now();
    await service.handlePartnerCallback(payload, signature, rawBody);

    const settlement = settlements.get('settlement-1');
    expect(settlement.status).toBe(SettlementStatus.COMPLETED);
    expect(settlement.completedAt).toBeInstanceOf(Date);
    expect(settlement.completedAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('does not set completedAt when the partner reports a failure', async () => {
    const { service, settlements } = makeService();
    settlements.set('settlement-1', { id: 'settlement-1', merchantId: 'm1', status: SettlementStatus.PROCESSING, payments: [] });
    const payload = { reference: 'settlement-1', status: 'failed' as const };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const signature = createHmac('sha256', SECRET).update(rawBody).digest('hex');

    await service.handlePartnerCallback(payload, signature, rawBody);

    expect(settlements.get('settlement-1').completedAt).toBeUndefined();
  });

  it('sets completedAt when processSettlement completes', async () => {
    const { service, settlements } = makeService();
    settlements.set('settlement-1', { id: 'settlement-1', merchantId: 'm1', status: SettlementStatus.PROCESSING });

    await service.processSettlement('settlement-1');

    expect(settlements.get('settlement-1').completedAt).toBeInstanceOf(Date);
  });
});

describe('processSettlement per-merchant lock (#1215)', () => {
  it('holds settlement-lock:{merchantId} for 5 minutes while processing, then releases it', async () => {
    const cache = { acquireLock: jest.fn().mockResolvedValue('token-1'), releaseLock: jest.fn().mockResolvedValue(true) };
    const { service, settlements } = makeService({ cache });
    settlements.set('settlement-1', { id: 'settlement-1', merchantId: 'merchant-42', status: SettlementStatus.PROCESSING });

    await service.processSettlement('settlement-1');

    expect(settlementLockKey('merchant-42')).toBe('settlement-lock:merchant-42');
    expect(SETTLEMENT_LOCK_TTL_MS).toBe(300_000);
    expect(cache.acquireLock).toHaveBeenCalledWith('settlement-lock:merchant-42', 300_000);
    expect((service as any).executeFiatTransfer).toHaveBeenCalled();
    expect(cache.releaseLock).toHaveBeenCalledWith('settlement-lock:merchant-42', 'token-1');
  });

  it('logs a warning and exits without transferring when the lock is held, so the job is retried', async () => {
    const cache = { acquireLock: jest.fn().mockResolvedValue(null), releaseLock: jest.fn() };
    const { service, settlements } = makeService({ cache });
    settlements.set('settlement-1', { id: 'settlement-1', merchantId: 'merchant-42', status: SettlementStatus.PROCESSING });
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await expect(service.processSettlement('settlement-1')).rejects.toBeInstanceOf(SettlementLockUnavailableError);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('settlement-lock:merchant-42'));
    expect((service as any).executeFiatTransfer).not.toHaveBeenCalled();
    expect(settlements.get('settlement-1').status).toBe(SettlementStatus.PROCESSING);
    expect(cache.releaseLock).not.toHaveBeenCalled();
  });

  it('releases the lock when the transfer fails', async () => {
    const cache = { acquireLock: jest.fn().mockResolvedValue('token-2'), releaseLock: jest.fn().mockResolvedValue(true) };
    const { service, settlements } = makeService({ cache });
    (service as any).executeFiatTransfer = jest.fn().mockRejectedValue(new Error('partner down'));
    settlements.set('settlement-1', { id: 'settlement-1', merchantId: 'm1', status: SettlementStatus.PROCESSING });

    await expect(service.processSettlement('settlement-1')).rejects.toThrow('partner down');
    expect(cache.releaseLock).toHaveBeenCalledWith('settlement-lock:m1', 'token-2');
  });
});

describe('Settlement completedAt indexes (#1216)', () => {
  it('indexes completedAt and (merchantId, completedAt)', () => {
    const indices = getMetadataArgsStorage().indices.filter((i) => i.target === Settlement);
    const columnsOf = (name: string) => {
      const index = indices.find((i) => i.name === name);
      return typeof index?.columns === 'function' ? undefined : index?.columns;
    };
    expect(indices.map((i) => i.name)).toEqual(
      expect.arrayContaining(['IDX_SETTLEMENT_COMPLETED_AT', 'IDX_SETTLEMENT_MERCHANT_COMPLETED_AT']),
    );
    expect(columnsOf('IDX_SETTLEMENT_MERCHANT_COMPLETED_AT')).toEqual(['merchantId', 'completedAt']);
  });
});

describe('Settlement feeRateApplied (#1217)', () => {
  it('persists the fee rate used when batching small payments', async () => {
    const { service, settlementsRepo, paymentsRepo } = makeService();
    const qb: any = {
      where: () => qb,
      andWhere: () => qb,
      orderBy: () => qb,
      getMany: async () => [
        { id: 'p1', merchantId: 'm1', amountUsd: '6.00' },
        { id: 'p2', merchantId: 'm1', amountUsd: '7.00' },
      ],
    };
    paymentsRepo.createQueryBuilder.mockReturnValue(qb);

    await service.batchSmallConfirmedPayments();

    expect(settlementsRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ feeRateApplied: '0.015000', feeAmountUsd: '0.195000', totalAmountUsd: '13.000000' }),
    );
  });
});
