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

    const service = new AdminAlertService(
      repo as never,
      {
        get: jest.fn((key: string) => (key === 'ADMIN_ALERT_COOLDOWN_MINUTES' ? '30' : undefined)),
      } as never,
    );
    const notify = jest.spyOn(service as any, 'notify').mockResolvedValue(undefined);

    const result = await service.raise({
      type: AdminAlertType.DB_POOL_EXHAUSTED,
      dedupeKey: 'db-pool-high-utilization',
      message: 'Pool utilization is high',
      thresholdValue: 1,
      cooldownMs: 60 * 60_000,
    });

    expect(result?.status).toBe(AdminAlertStatus.ACKNOWLEDGED);
    expect(notify).not.toHaveBeenCalled();

    findOne.mockResolvedValue({
      id: 'alert-3',
      type: AdminAlertType.DB_POOL_EXHAUSTED,
      dedupeKey: 'db-pool-exhausted',
      status: AdminAlertStatus.ACKNOWLEDGED,
      message: 'old',
      occurrenceCount: 1,
      thresholdValue: 1,
      metadata: null,
      lastNotifiedAt,
      acknowledgedAt: lastNotifiedAt,
      acknowledgedBy: 'admin-1',
    });

    await service.raise({
      type: AdminAlertType.DB_POOL_EXHAUSTED,
      dedupeKey: 'db-pool-exhausted',
      message: 'Pool exhausted',
      thresholdValue: 1,
    });

    expect(notify).toHaveBeenCalledTimes(1);
  });
});
