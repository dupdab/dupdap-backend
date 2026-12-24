import { BullModule } from '@nestjs/bull';
import { ClassSerializerInterceptor, Logger, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as Joi from 'joi';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { AdminAlertModule } from './alerts/admin-alert.module';
import { AmlModule } from './aml/aml.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { MerchantAnalyticsModule } from './analytics/merchant-analytics.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { MerchantsModule } from './merchants/merchants.module';
import { GroupsModule } from './groups/groups.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentsModule } from './payments/payments.module';
import { RecurringPaymentsModule } from './recurring-payments/recurring-payments.module';
import { QueueModule } from './queues/queue.module';
import { SettlementsModule } from './settlements/settlements.module';
import { StellarModule } from './stellar/stellar.module';
import { WaitlistModule } from './waitlist/waitlist.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { AppThrottlerGuard } from './auth/guards/throttler.guard';
import { EmailModule } from './email/email.module';
import { SentryInterceptor } from './common/interceptors/sentry.interceptor';
import { SentryModule } from './sentry/sentry.module';
import { CronModule } from './cron/cron.module';
import { DatabaseModule } from './database/database.module';
import { SlowQueryLogger } from './database/slow-query.logger';
import { BackupModule } from './backup/backup.module';
import { PrometheusModule } from './prometheus/prometheus.module';
import { AuditModule } from './audit/audit.module';
import { RetryModule } from './retry/retry.module';
import { HttpMetricsInterceptor } from './prometheus/http-metrics.interceptor';
import { AllExceptionsFilter } from './core/filters/all-exceptions.filter';

import { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { CookieConfigMiddleware } from './common/middleware/cookie-config.middleware';
import { MaintenanceModeMiddleware } from './runtime-config/middleware/maintenance-mode.middleware';
import { TlsEnforcementMiddleware } from './security/tls-enforcement.middleware';
import { SensitiveAccessLogMiddleware } from './security/sensitive-access.middleware';
import { CacheWarmupService } from './cache/cache-warmup.service';

import { CacheModule as NestCacheModule } from '@nestjs/cache-manager';
import * as redisStore from 'cache-manager-redis-store';
import Redis from 'ioredis';

import { CacheModule } from './cache/cache.module';
import { ApiKeyRateLimitGuard } from './auth/guards/api-key-rate-limit.guard';
import { RateLimitService } from './auth/rate-limit.service';

/**
 * Resolve the effective TypeORM `synchronize` flag.
 *
 * `synchronize` is hard-disabled outside development regardless of any env
 * var, so a misconfigured staging/production deploy can never let TypeORM
 * silently drop columns that don't match entities (#943). In development it
 * may still be enabled via `DB_SYNCHRONIZE`.
 */
function resolveSynchronize(config: ConfigService): boolean {
  const nodeEnv = config.get<string>('NODE_ENV', 'development');
  if (nodeEnv !== 'development') {
    return false;
  }
  return config.get<string>('DB_SYNCHRONIZE', 'false') === 'true';
}

/**
 * Startup assertion: refuse to boot if synchronize is enabled in production.
 * Throws (and exits) rather than letting TypeORM mutate the schema.
 */
function assertSynchronizeSafe(config: ConfigService): void {
  const nodeEnv = config.get<string>('NODE_ENV', 'development');
  const requested = config.get<string>('DB_SYNCHRONIZE', 'false') === 'true';
  if (nodeEnv === 'production' && requested) {
    new Logger('AppModule').error(
      'FATAL: DB_SYNCHRONIZE=true is not allowed in production. Refusing to start (#943).',
    );
    throw new Error(
      'DB_SYNCHRONIZE must be false in production; TypeORM synchronize is hard-disabled (#943).',
    );
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'staging', 'production')
          .default('development'),
        EMAIL_PROVIDER: Joi.string().valid('smtp', 'sendgrid').default('smtp'),
        EMAIL_SMTP_HOST: Joi.string().default('smtp.sendgrid.net'),
        EMAIL_SMTP_PORT: Joi.number().port().default(587),
        EMAIL_SMTP_USER: Joi.string().default('apikey'),
        EMAIL_SMTP_PASS: Joi.string().default(''),
        SENDGRID_API_KEY: Joi.string().allow('').default(''),
      }),
    }),
    CacheModule,
    NestCacheModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (config: ConfigService) => {
        const host = config.get('REDIS_HOST', 'localhost');
        const port = config.get<number>('REDIS_PORT', 6379);
        const password = config.get<string>('REDIS_PASSWORD');
        const ttl = config.get<number>('CACHE_TTL', 300);
        try {
          const client = new Redis({ host, port, password });
          await client.ping();
          new Logger('AppModule').log('Redis cache connected successfully');
          return {
            store: redisStore,
            redisInstance: client,
            ttl,
          };
        } catch (error) {
          new Logger('AppModule').warn(`Redis cache unavailable, falling back to memory store: ${error.message}`);
          return {
            store: 'memory',
            ttl,
          };
        }
      },
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: Number(config.get('THROTTLE_DEFAULT_TTL_MS', 60000)),
            limit: Number(config.get('THROTTLE_DEFAULT_LIMIT', 100)),
          },
          {
            name: 'authenticated',
            ttl: Number(config.get('THROTTLE_AUTHENTICATED_TTL_MS', 60000)),
            limit: Number(config.get('THROTTLE_AUTHENTICATED_LIMIT', 1000)),
          },
        ],
      }),
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        redis: {
          host: config.get('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
          password: config.get<string | undefined>('REDIS_PASSWORD'),
        },
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        assertSynchronizeSafe(config);
        return {
          type: 'postgres',
          host: config.get('DB_HOST', 'localhost'),
          port: config.get<number>('DB_PORT', 5432),
          username: config.get('DB_USER', 'postgres'),
          password: config.get('DB_PASSWORD'),
          database: config.get('DB_NAME', 'dupdub'),
          entities: [__dirname + '/**/*.entity{.ts,.js}'],
          synchronize: resolveSynchronize(config),
          logging: config.get('NODE_ENV') === 'development',
          // Slow-query profiler (#533): queries slower than this log a WARN
          // with full text + params and bump db_slow_query_total{table}.
          maxQueryExecutionTime: config.get<number>('DB_SLOW_QUERY_THRESHOLD_MS', 1000),
          logger: new SlowQueryLogger(
            config.get<number>('DB_SLOW_QUERY_THRESHOLD_MS', 1000),
          ),
          extra: {
            max: config.get<number>('DB_POOL_MAX', 10),
            min: config.get<number>('DB_POOL_MIN', 2),
            connectionTimeoutMillis: config.get<number>('DB_ACQUIRE_TIMEOUT_MS', 10000),
            idleTimeoutMillis: config.get<number>('DB_IDLE_TIMEOUT_MS', 60000),
          },
        };
      },
      inject: [ConfigService],
    }),
    HealthModule,
    SentryModule,
    PrometheusModule,
    CronModule,
    DatabaseModule,
    BackupModule,
    EmailModule,
    AdminModule,
    AmlModule,
    AnalyticsModule,
    MerchantAnalyticsModule,
    AdminAlertModule,
    AuthModule,
    MerchantsModule,
    GroupsModule,
    NotificationsModule,
    PaymentsModule,
    RecurringPaymentsModule,
    StellarModule,
    SettlementsModule,
    RetryModule,
    WebhooksModule,
    WaitlistModule,
    QueueModule,
    AuditModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ApiKeyRateLimitGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: HttpMetricsInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: SentryInterceptor,
    },
    {
      // Applies @Exclude()/@Transform() on entities (e.g. Merchant.totpSecret) to every response.
      provide: APP_INTERCEPTOR,
      useClass: ClassSerializerInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    CacheWarmupService,
    RateLimitService,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(
        CorrelationIdMiddleware,
        CookieConfigMiddleware,
        MaintenanceModeMiddleware,
        TlsEnforcementMiddleware,
        SensitiveAccessLogMiddleware,
      )
      .forRoutes('*');
  }
}
