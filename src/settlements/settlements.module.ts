import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettlementsService } from './settlements.service';
import { AdminSettlementsController } from './admin-settlements.controller';
import { Settlement } from './entities/settlement.entity';
import { Payment } from '../payments/entities/payment.entity';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AdminAlertModule } from '../alerts/admin-alert.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { EmailModule } from '../email/email.module';
import { MerchantsModule } from '../merchants/merchants.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StellarModule } from '../stellar/stellar.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { CronModule } from '../cron/cron.module';
import { RetryModule } from '../retry/retry.module';
import { SettlementPdfService } from './settlement-pdf.service';
import { SettlementExport } from './entities/settlement-export.entity';
import { SettlementCsvExportService } from './settlement-csv-export.service';
import { MerchantSettlementExportController } from './merchant-settlement-export.controller';

import { RuntimeConfigModule } from '../runtime-config/runtime-config.module';

import { CacheModule } from '../cache/cache.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Settlement, Payment, AuditLog, SettlementExport]),
    AdminAlertModule,
    WebhooksModule,
    EmailModule,
    MerchantsModule,
    NotificationsModule,
    StellarModule,
    AnalyticsModule,
    CronModule,
    RetryModule,
    RuntimeConfigModule,
    CacheModule,
  ],
  controllers: [AdminSettlementsController, MerchantSettlementExportController],
  providers: [SettlementsService, SettlementPdfService, SettlementCsvExportService],
  exports: [SettlementsService, SettlementPdfService],
})
export class SettlementsModule {}
