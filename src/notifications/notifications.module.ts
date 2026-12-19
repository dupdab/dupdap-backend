import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { EmailProcessor } from './email.processor';
import { EmailService } from './email.service';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([EmailDeliveryLog, NotificationPreference, InAppNotification]),
    BullModule.registerQueue({ name: EMAIL_DELIVERY_QUEUE }),
    // TODO(#1279): SMS delivery is not implemented yet; keep the queue registered
    // so dispatched SMS jobs are handled by SmsProcessor (which logs a warning and
    // throws NotImplementedException) instead of being silently dropped.
    BullModule.registerQueueAsync({
      name: SMS_DELIVERY_QUEUE,
      inject: [QueueConfigService],
      useFactory: (queueConfig: QueueConfigService) => ({
        limiter: { max: queueConfig.smsRateLimitPerMinute, duration: 60_000 },
      }),
    }),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, EmailProcessor, EmailService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
