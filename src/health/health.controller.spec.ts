import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bull';
import { HealthController } from './health.controller';
import { CacheService } from '../cache/cache.service';
import { CacheWarmupService } from '../cache/cache-warmup.service';
import { QUEUE_NAMES } from '../queues/queue.constants';

describe('HealthController', () => {
  let controller: HealthController;
  let db: { pingCheck: jest.Mock };
  let http: { pingCheck: jest.Mock };
  let cache: { ping: jest.Mock };
  let cacheWarmup: { isWarmed: jest.Mock };

  beforeEach(async () => {
    db = { pingCheck: jest.fn().mockResolvedValue({ database: { status: 'up' } }) };
    http = { pingCheck: jest.fn().mockResolvedValue({ stellar: { status: 'up' } }) };
    cache = { ping: jest.fn().mockResolvedValue('PONG') };
    cacheWarmup = { isWarmed: jest.fn().mockReturnValue(true) };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: 'HealthCheckService', useValue: {} },
        { provide: 'TypeOrmHealthIndicator', useValue: db },
        { provide: 'HttpHealthIndicator', useValue: http },
        { provide: ConfigService, useValue: { get: jest.fn((_k: string, d?: string) => d) } },
        { provide: CacheService, useValue: cache },
        { provide: getQueueToken(QUEUE_NAMES.webhookDelivery), useValue: {} },
        { provide: CacheWarmupService, useValue: cacheWarmup },
      ],
    })
      .overrideProvider('HealthCheckService')
      .useValue({})
      .overrideProvider('TypeOrmHealthIndicator')
      .useValue(db)
      .overrideProvider('HttpHealthIndicator')
      .useValue(http)
      .compile();

    controller = module.get<HealthController>(HealthController);
  });

  describe('liveness', () => {
    it('returns ok when all dependencies are healthy', () => {
      expect(controller.liveness()).toEqual({ status: 'ok' });
      expect(controller.live()).toEqual({ status: 'ok' });
    });

    it('still returns 200 when downstream dependencies are down', () => {
      db.pingCheck.mockRejectedValue(new Error('db down'));
      cache.ping.mockRejectedValue(new Error('redis down'));
      http.pingCheck.mockRejectedValue(new Error('stellar down'));

      expect(controller.liveness()).toEqual({ status: 'ok' });
      expect(controller.live()).toEqual({ status: 'ok' });
    });
  });

  describe('readiness', () => {
    it('returns ready when all checks pass', async () => {
      await expect(controller.ready()).resolves.toEqual({ status: 'ready' });
    });

    it('returns 503 with database down when DB is unreachable', async () => {
      db.pingCheck.mockRejectedValue(new Error('db unreachable'));

      await expect(controller.ready()).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        response: expect.objectContaining({ database: 'rejected' }),
      });
    });

    it('returns 503 with redis down when Redis is unreachable', async () => {
      cache.ping.mockRejectedValue(new Error('redis unreachable'));

      await expect(controller.ready()).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        response: expect.objectContaining({ redis: 'rejected' }),
      });
    });
  });
});
