let uuidCounter = 0;
jest.mock('uuid', () => ({ v4: () => `uuid-${++uuidCounter}` }));
jest.mock('qrcode', () => ({ toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,mock') }));

import { PaymentsService } from './payments.service';
import { BatchCreatePaymentDto, BatchPaymentItemDto } from './dto/batch-create-payment.dto';

describe('PaymentsService.createBatch — per-item idempotency (#1205)', () => {
  let service: PaymentsService;
  let repoSave: jest.Mock;
  let cacheStore: Map<string, unknown>;

  const item = (memo: string, overrides: Partial<BatchPaymentItemDto> = {}): BatchPaymentItemDto => ({
    amountUsd: 10,
    memo,
    ...overrides,
  });
  const batch = (...payments: BatchPaymentItemDto[]): BatchCreatePaymentDto => ({ payments });

  beforeEach(() => {
    uuidCounter = 0;
    cacheStore = new Map();
    repoSave = jest.fn(async (records) => records);
    const paymentsRepo = { create: jest.fn((data) => data), save: repoSave, findOne: jest.fn() };
    const stellar = {
      getDepositAddress: jest.fn().mockReturnValue('GDEPOSITADDR'),
      generateMemo: jest.fn().mockReturnValue('MEMO1234'),
    };
    const escrow = { createPayment: jest.fn().mockReturnValue({ expiryLedger: 1360 }) };
    const cache = {
      get: jest.fn(async (key: string) => (cacheStore.has(key) ? cacheStore.get(key) : null)),
      set: jest.fn(async (key: string, value: unknown) => {
        cacheStore.set(key, value);
      }),
    };

    service = new PaymentsService(
      paymentsRepo as any,
      {} as any,
      stellar as any,
      {} as any,
      {} as any,
      {} as any,
      escrow as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      cache as any,
    );
  });

  it('creates new items and returns cached results for duplicates in a mixed batch', async () => {
    const first = await service.createBatch(
      'merchant-1',
      batch(item('A', { idempotencyKey: 'key-a' }), item('B', { idempotencyKey: 'key-b' })),
    );
    expect(first.createdCount).toBe(2);
    expect(first.duplicateCount).toBe(0);

    const second = await service.createBatch(
      'merchant-1',
      batch(item('A', { idempotencyKey: 'key-a' }), item('C', { idempotencyKey: 'key-c' })),
    );

    // The duplicate no longer poisons the batch: C is created, A is replayed.
    expect(second.count).toBe(2);
    expect(second.createdCount).toBe(1);
    expect(second.duplicateCount).toBe(1);
    expect(second.items[0]).toEqual({ ...first.items[0], duplicate: true });
    expect(second.items[1].duplicate).toBe(false);
    expect(second.items[1].paymentId).not.toBe(first.items[0].paymentId);
    expect(second.items[1].paymentId).not.toBe(first.items[1].paymentId);
    expect(second.paymentIds).toEqual([first.items[0].paymentId, second.items[1].paymentId]);

    // Only the new item was persisted on the second call.
    expect(repoSave).toHaveBeenCalledTimes(2);
    expect(repoSave.mock.calls[1][0]).toHaveLength(1);
    expect(repoSave.mock.calls[1][0][0].description).toBe('C');
  });

  it('keys items by X-Request-ID and contents when no item key is given', async () => {
    const first = await service.createBatch('merchant-1', batch(item('A'), item('B')), 'req-1');
    const retry = await service.createBatch('merchant-1', batch(item('A'), item('B'), item('C')), 'req-1');

    expect(retry.duplicateCount).toBe(2);
    expect(retry.createdCount).toBe(1);
    expect(retry.items.slice(0, 2).map((i) => i.paymentId)).toEqual(first.paymentIds);
    expect(retry.items[2].duplicate).toBe(false);
  });

  it('answers a fully duplicate batch without persisting anything', async () => {
    const first = await service.createBatch('merchant-1', batch(item('A'), item('B')), 'req-2');
    const replay = await service.createBatch('merchant-1', batch(item('A'), item('B')), 'req-2');

    expect(replay.createdCount).toBe(0);
    expect(replay.paymentIds).toEqual(first.paymentIds);
    expect(repoSave).toHaveBeenCalledTimes(1);
  });

  it('creates an item repeated within one batch only once', async () => {
    const result = await service.createBatch(
      'merchant-1',
      batch(item('A', { idempotencyKey: 'same' }), item('A', { idempotencyKey: 'same' })),
    );

    expect(result.createdCount).toBe(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.items[1].paymentId).toBe(result.items[0].paymentId);
    expect(repoSave.mock.calls[0][0]).toHaveLength(1);
  });

  it('scopes keys to the merchant', async () => {
    await service.createBatch('merchant-1', batch(item('A', { idempotencyKey: 'shared' })));
    const other = await service.createBatch('merchant-2', batch(item('A', { idempotencyKey: 'shared' })));

    expect(other.createdCount).toBe(1);
  });

  it('creates every item when neither an item key nor a request id is supplied', async () => {
    await service.createBatch('merchant-1', batch(item('A')));
    const again = await service.createBatch('merchant-1', batch(item('A')));

    expect(again.createdCount).toBe(1);
    expect(again.duplicateCount).toBe(0);
  });
});
