import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { ConfigModule } from '@nestjs/config';
import { QUEUE_LIST } from './queue.constants';
import { QueueConfigService } from '../config/queue-config.service';
import {
  SettlementQueueProcessor,
  SorobanEventDlqProcessor,
  StellarMonitorQueueProcessor,
} from './queue.processors';
import { QueueAdminController } from './queue-admin.controller';
import { QueueMetricsService } from './queue-metrics.service';
import { StellarModule } from '../stellar/stellar.module';
import { AdminAlertModule } from '../alerts/admin-alert.module';
import { SettlementsModule } from '../settlements/settlements.module';
import { CacheModule } from '../cache/cache.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Settlement } from '../settlements/entities/settlement.entity';
import { Payment } from '../payments/entities/payment.entity';
import { QueueMetric } from './queue-metric.entity';

@Module({
  imports: [
    ConfigModule,
    BullModule.registerQueueAsync({
      inject: [QueueConfigService],
      useFactory: (queueConfig: QueueConfigService) =>
        QUEUE_LIST.map((name) => ({
          name,
          defaultJobOptions: {
            removeOnFail: false,
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
          },
          ...queueConfig.getStalledJobSettings(name),
        })),
    }),
    forwardRef(() => StellarModule),
    forwardRef(() => SettlementsModule),
    AdminAlertModule,
    CacheModule,
    TypeOrmModule.forFeature([Settlement, Payment, QueueMetric]),
  ],
  controllers: [QueueAdminController],
  providers: [
    QueueConfigService,
    SettlementQueueProcessor,
    StellarMonitorQueueProcessor,
    SorobanEventDlqProcessor,
    QueueMetricsService,
  ],
  exports: [BullModule],
})
export class QueueModule {}
