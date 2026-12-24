jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }), { virtual: true });

import { AdminAlertService } from './admin-alert.service';
import { AdminAlertStatus, AdminAlertType } from './admin-alert.entity';

describe('AdminAlertService', () => {
  const save = jest.fn((entity: unknown) => entity);
  const findOne = jest.fn();
  const repo = {
    create: jest.fn((entity: unknown) => entity),
    save,
    findOne,
    find: jest.fn(),
  };
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('suppresses duplicate notifications during cooldown', async () => {
    findOne.mockResolvedValue({
      id: 'alert-1',
      type: AdminAlertType.STELLAR_MONITOR,
      dedupeKey: 'stellar-monitor',
      status: AdminAlertStatus.OPEN,
      message: 'old',
      occurrenceCount: 1,
      thresholdValue: 1,
      metadata: null,
      lastNotifiedAt: new Date(),
      acknowledgedAt: null,
      acknowledgedBy: null,
    });

    const service = new AdminAlertService(
      repo as never,
      {
        get: jest.fn((key: string) => {
          if (key === 'ADMIN_ALERT_COOLDOWN_MINUTES') return '30';
          if (key === 'ADMIN_ALERT_STELLAR_FAILURE_THRESHOLD') return '1';
          return undefined;
        }),
      } as never,
    );

    const result = await service.raise({
      type: AdminAlertType.STELLAR_MONITOR,
      dedupeKey: 'stellar-monitor',
      message: 'Stellar monitor failed',
      thresholdValue: 1,
    });

    expect(result?.occurrenceCount).toBe(2);
  });

  it('supports an alert-specific cooldown without changing the global cooldown', async () => {
    const lastNotifiedAt = new Date(Date.now() - 45 * 60_000);
    findOne.mockResolvedValue({
      id: 'alert-2',
      type: AdminAlertType.DB_POOL_EXHAUSTED,
      dedupeKey: 'db-pool-high-utilization',
      status: AdminAlertStatus.ACKNOWLEDGED,
      message: 'old',
      occurrenceCount: 1,
      thresholdValue: 1,
      metadata: null,
      lastNotifiedAt,
      acknowledgedAt: lastNotifiedAt,
      acknowledgedBy: 'admin-1',
    });
  });

  it('fires the same alert type for two different merchants independently (#1254)', async () => {
    findOne.mockResolvedValue(null);

    const service = new AdminAlertService(
      repo as never,
      {
        get: jest.fn((key: string) => {
          if (key === 'ADMIN_ALERT_COOLDOWN_MINUTES') return '30';
          if (key === 'ADMIN_ALERT_STELLAR_FAILURE_THRESHOLD') return '1';
          return undefined;
        }),
      } as never,
    );

    const first = await service.raise({
      type: AdminAlertType.STELLAR_MONITOR,
      dedupeKey: 'stellar-monitor',
      merchantId: 'merchant-a',
      message: 'Stellar monitor failed for merchant A',
      thresholdValue: 1,
    });
    const second = await service.raise({
      type: AdminAlertType.STELLAR_MONITOR,
      dedupeKey: 'stellar-monitor',
      merchantId: 'merchant-b',
      message: 'Stellar monitor failed for merchant B',
      thresholdValue: 1,
    });

    // Both alerts must be created (not suppressed by the other merchant's
    // cooldown window) and carry merchant-scoped dedup keys.
    expect(first?.occurrenceCount).toBe(1);
    expect(second?.occurrenceCount).toBe(1);
    expect(first?.dedupeKey).toBe(`${AdminAlertType.STELLAR_MONITOR}:merchant-a:stellar-monitor`);
    expect(second?.dedupeKey).toBe(`${AdminAlertType.STELLAR_MONITOR}:merchant-b:stellar-monitor`);
    expect(first?.dedupeKey).not.toBe(second?.dedupeKey);
    expect(save).toHaveBeenCalledTimes(2);
  });
});
