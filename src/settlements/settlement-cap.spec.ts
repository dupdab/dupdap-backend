import { UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SETTLEMENT_CONFIG_DEFAULTS } from '../runtime-config/runtime-config.service';
import { DEFAULT_MAX_SINGLE_SETTLEMENT_USD, MAX_SINGLE_SETTLEMENT_KEY, SettlementsService } from './settlements.service';

function makeService(opts: { runtime?: unknown; env?: Record<string, string> } = {}) {
  const runtimeConfig = { get: jest.fn().mockResolvedValue(opts.runtime) };
  const service = new SettlementsService(
    {} as any,
    {} as any,
    undefined,
    {} as any,
    new ConfigService(opts.env ?? {}),
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    undefined,
    runtimeConfig as any,
  );
  return { service, runtimeConfig };
}

describe('Maximum single settlement amount (#1213)', () => {
  it('defaults to $500,000 and is registered as a runtime config key', async () => {
    const { service, runtimeConfig } = makeService();
    expect(DEFAULT_MAX_SINGLE_SETTLEMENT_USD).toBe(500_000);
    expect((SETTLEMENT_CONFIG_DEFAULTS as Record<string, unknown>)[MAX_SINGLE_SETTLEMENT_KEY]).toBe(500000);
    await expect(service.getMaxSingleSettlementUsd()).resolves.toBe(500_000);
    expect(runtimeConfig.get).toHaveBeenCalledWith('settlements.max_single_settlement_usd');
  });

  it('uses the runtime config value so the cap changes without a redeploy', async () => {
    const { service } = makeService({ runtime: '250000' });
    await expect(service.getMaxSingleSettlementUsd()).resolves.toBe(250_000);
  });

  it('falls back to the MAX_SINGLE_SETTLEMENT_USD environment variable', async () => {
    const { service } = makeService({ env: { MAX_SINGLE_SETTLEMENT_USD: '750000' } });
    await expect(service.getMaxSingleSettlementUsd()).resolves.toBe(750_000);
  });

  it('returns 422 when the gross amount exceeds the cap', async () => {
    const { service } = makeService({ runtime: 1000 });

    const error = await service.assertWithinSettlementCap(1000.01, 'm1').catch((e) => e);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(error.getStatus()).toBe(422);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ code: 'SETTLEMENT_EXCEEDS_MAX_AMOUNT', maxSingleSettlementUsd: 1000, grossAmountUsd: 1000.01 }),
    );
    await expect(service.assertWithinSettlementCap(1000, 'm1')).resolves.toBeUndefined();
  });
});
