import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntitySubscriberInterface, EventSubscriber, InsertEvent } from 'typeorm';
import { Repository } from 'typeorm';
import { NotificationPreference } from './entities/notification-preference.entity';

/**
 * Seeds default notification preferences whenever a merchant is created.
 *
 * Errors are logged and swallowed so a failure here never breaks the
 * merchant creation transaction or TypeORM event propagation.
 */
@EventSubscriber()
@Injectable()
export class MerchantNotificationDefaultsSubscriber
  implements EntitySubscriberInterface
{
  private readonly logger = new Logger(
    MerchantNotificationDefaultsSubscriber.name,
  );

  constructor(
    @InjectRepository(NotificationPreference)
    private readonly preferenceRepository: Repository<NotificationPreference>,
  ) {}

  listenTo(): Function {
    return Object;
  }

  async afterInsert(event: InsertEvent<any>): Promise<void> {
    const entity = event.entity;
    if (!entity || !this.isMerchant(entity)) {
      return;
    }

    try {
      const merchantId: string = entity.id;
      const defaults = this.buildDefaults(merchantId);
      await this.preferenceRepository.save(defaults);
    } catch (error) {
      this.logger.error(
        `Failed to create default notification preferences for merchant ${entity?.id}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // Intentionally do not rethrow: merchant creation must still succeed.
    }
  }

  private isMerchant(entity: any): boolean {
    return (
      typeof entity === 'object' &&
      entity !== null &&
      typeof entity.id === 'string' &&
      (entity.constructor?.name === 'Merchant' ||
        entity.constructor?.name === 'MerchantEntity')
    );
  }

  private buildDefaults(merchantId: string): Partial<NotificationPreference>[] {
    return [
      {
        merchantId,
        channel: 'email',
        enabled: true,
      },
      {
        merchantId,
        channel: 'sms',
        enabled: false,
      },
      {
        merchantId,
        channel: 'in_app',
        enabled: true,
      },
    ];
  }
}
