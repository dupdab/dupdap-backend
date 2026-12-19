import { Module, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { CronAdminController } from './cron-admin.controller';
import { Merchant } from '../merchants/entities/merchant.entity';
import { Payment } from '../payments/entities/payment.entity';
import { FeeConfig } from '../fee-config/entities/fee-config.entity';
import { FeeHistory } from '../fee-config/entities/fee-history.entity';
import { CronModule } from '../cron/cron.module';
import { CronJobLog } from '../cron/entities/cron-job-log.entity';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AuditService } from '../audit/audit.service';
import { RatesModule } from '../rates/rates.module';
import { CacheModule } from '../cache/cache.module';
import { Settlement } from '../settlements/entities/settlement.entity';
import { StellarModule } from '../stellar/stellar.module';
import { BlockchainWalletModule } from '../blockchain-wallet/blockchain-wallet.module';
import { IpAllowlistGuard } from '../security/ip-allowlist.guard';
import { EncryptionAdminController } from './encryption-admin.controller';
import { WebhookDeliveryLog } from '../webhooks/entities/webhook-delivery-log.entity';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { AmlModule } from '../aml/aml.module';
import { AnalyticsExportService } from './analytics-export.service';
import { AnalyticsExportController } from './analytics-export.controller';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Merchant,
      Payment,
      Settlement,
      FeeConfig,
      FeeHistory,
      AuditLog,
      CronJobLog,
      WebhookDeliveryLog,
      MonthlyPaymentVolume,
    ]),
    CronModule,
    RatesModule,
    CacheModule,
    StellarModule,
    BlockchainWalletModule,
    WebhooksModule,
    AmlModule,
    MailModule,
  ],
  controllers: [AdminController, CronAdminController, EncryptionAdminController, AnalyticsExportController],
  providers: [AdminService, AuditService, IpAllowlistGuard, AnalyticsExportService],
  exports: [AdminService, TypeOrmModule, IpAllowlistGuard],
})
export class AdminModule implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminModule.name);

  constructor(private readonly adminService: AdminService) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const result = await this.adminService.validateRuntimeConfig();
      if (result.invalid.length > 0) {
        this.logger.warn(
          `Runtime config validation found ${result.invalid.length} invalid value(s): ${result.invalid
            .map((entry) => entry.key)
            .join(', ')}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Runtime config startup validation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
