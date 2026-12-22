import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { dbPoolUtilizationRatio, PoolMonitorService } from './pool-monitor.service';
import { AdminAlertService } from '../alerts/admin-alert.service';
import { AdminAlertType } from '../alerts/admin-alert.entity';
import { DataSource } from 'typeorm';

describe('PoolMonitorService', () => {
  let alertService: { raise: jest.Mock };

  const makePool = (total: number, idle: number, waiting: number, max = 20) => ({
    totalCount: total,
    idleCount: idle,
    waitingCount: waiting,
    options: { max },
  });

  const makeDataSource = (pool: ReturnType<typeof makePool>) =>
    ({
      driver: { master: pool },
    }) as unknown as DataSource;

  beforeEach(() => {
    alertService = { raise: jest.fn().mockResolvedValue(undefined) };
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  async function compileModule(pool: ReturnType<typeof makePool>) {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PoolMonitorService,
        { provide: getDataSourceToken(), useValue: makeDataSource(pool) },
        { provide: AdminAlertService, useValue: alertService },
      ],
    }).compile();

    return module.get<PoolMonitorService>(PoolMonitorService);
  }

  describe('checkPool', () => {
    it('does not raise an alert when no connections are waiting', async () => {
      const svc = await compileModule(makePool(10, 5, 0));
      const checkPool = (svc as any).checkPool.bind(svc);
      await checkPool();

      expect(alertService.raise).not.toHaveBeenCalled();
    });

    it('raises a DB_POOL_EXHAUSTED alert when connections are waiting', async () => {
      const svc = await compileModule(makePool(10, 3, 4));
      const checkPool = (svc as any).checkPool.bind(svc);
      await checkPool();

      expect(alertService.raise).toHaveBeenCalledTimes(1);
      expect(alertService.raise).toHaveBeenCalledWith(
        expect.objectContaining({
          type: AdminAlertType.DB_POOL_EXHAUSTED,
          dedupeKey: 'db-pool-exhausted',
          thresholdValue: 1,
          metadata: { total: 10, active: 7, idle: 3, waiting: 4 },
        }),
      );
    });

    it('exports active connections divided by the configured pool maximum', async () => {
      const svc = await compileModule(makePool(12, 4, 0, 16));
      await (svc as any).checkPool();

      const metric = await dbPoolUtilizationRatio.get();
      expect(metric.values[0].value).toBe(0.5);
    });

    it('raises a high-utilization alert only after remaining above 80% for 60 seconds', async () => {
      const svc = await compileModule(makePool(9, 0, 0, 10));
      const now = jest.spyOn(Date, 'now');
      now.mockReturnValue(1_000);

      await (svc as any).checkPool();
      expect(alertService.raise).not.toHaveBeenCalled();

      now.mockReturnValue(60_999);
      await (svc as any).checkPool();
      expect(alertService.raise).not.toHaveBeenCalled();

      now.mockReturnValue(61_000);
      await (svc as any).checkPool();
      expect(alertService.raise).toHaveBeenCalledWith(
        expect.objectContaining({
          dedupeKey: 'db-pool-high-utilization',
          cooldownMs: 60 * 60_000,
        }),
      );
    });

    it('clears the high-utilization timer when utilization returns to 80% or less', async () => {
      const pool = makePool(9, 0, 0, 10);
      const svc = await compileModule(pool);
      const now = jest.spyOn(Date, 'now');
      now.mockReturnValue(1_000);

      await (svc as any).checkPool();
      pool.totalCount = 8;
      now.mockReturnValue(31_000);
      await (svc as any).checkPool();

      pool.totalCount = 9;
      now.mockReturnValue(61_000);
      await (svc as any).checkPool();
      now.mockReturnValue(90_999);
      await (svc as any).checkPool();
      expect(alertService.raise).not.toHaveBeenCalled();

      now.mockReturnValue(91_000);
      await (svc as any).checkPool();

      expect(alertService.raise).toHaveBeenCalledWith(
        expect.objectContaining({ dedupeKey: 'db-pool-high-utilization' }),
      );
    });

    it('logs a warning when the pool is exhausted', async () => {
      const svc = await compileModule(makePool(10, 3, 4));
      const checkPool = (svc as any).checkPool.bind(svc);

      const loggerWarn = jest.spyOn((svc as any).logger, 'warn');
      await checkPool();

      expect(loggerWarn).toHaveBeenCalledWith(expect.stringContaining('[DB Pool] Pool exhausted'));
    });

    it('does not raise an alert when the pool driver is unavailable', async () => {
      const ds = { driver: null } as unknown as DataSource;
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          PoolMonitorService,
          { provide: getDataSourceToken(), useValue: ds },
          { provide: AdminAlertService, useValue: alertService },
        ],
      }).compile();

      const svc = module.get<PoolMonitorService>(PoolMonitorService);
      const checkPool = (svc as any).checkPool.bind(svc);
      await checkPool();

      expect(alertService.raise).not.toHaveBeenCalled();
    });
  });
});
