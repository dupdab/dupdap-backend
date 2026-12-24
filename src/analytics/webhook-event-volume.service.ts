import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WebhookEventVolumeDaily } from './entities/webhook-event-volume.entity';
import { addUtcDays, parseIsoDate, resolveAnalyticsWindow } from '../common/date-range.util';

export interface WebhookEventVolumeRow {
  eventType: string;
  day: string;
  deliveryCount: number;
  successCount: number;
  failureCount: number;
}

@Injectable()
export class WebhookEventVolumeService {
  constructor(
    @InjectRepository(WebhookEventVolumeDaily)
    private readonly repo: Repository<WebhookEventVolumeDaily>,
  ) {}

  /** Increment the daily delivery counter for a merchant's webhook event type. */
  async recordDelivery(
    merchantId: string,
    eventType: string,
    status: 'success' | 'failure',
    at: Date = new Date(),
  ): Promise<void> {
    const day = at.toISOString().slice(0, 10);
    const success = status === 'success' ? 1 : 0;
    const failure = status === 'success' ? 0 : 1;
    await this.repo
      .createQueryBuilder()
      .insert()
      .into(WebhookEventVolumeDaily)
      .values({
        merchantId,
        eventType,
        day,
        deliveryCount: 1,
        successCount: success,
        failureCount: failure,
      })
      .orUpdate(
        ['delivery_count', 'success_count', 'failure_count'],
        ['merchant_id', 'event_type', 'day'],
        {
          overwrite: [
            'delivery_count',
            'success_count',
            'failure_count',
          ],
        },
      )
      .execute();
  }

  async getEventVolume(params: {
    merchantId?: string;
    from?: string;
    to?: string;
  }): Promise<{ from: string; to: string; events: WebhookEventVolumeRow[] }> {
    const window = resolveAnalyticsWindow({
      start: params.from ? parseIsoDate(params.from) : undefined,
      end: params.to ? addUtcDays(parseIsoDate(params.to), 1) : undefined,
    });
    const fromDay = window.start.toISOString().slice(0, 10);
    const toDay = addUtcDays(window.endExclusive, -1).toISOString().slice(0, 10);

    const qb = this.repo
      .createQueryBuilder('v')
      .select('v.eventType', 'eventType')
      .addSelect('SUM(v.deliveryCount)', 'deliveryCount')
      .addSelect('SUM(v.successCount)', 'successCount')
      .addSelect('SUM(v.failureCount)', 'failureCount')
      .where('v.day >= :fromDay AND v.day <= :toDay', { fromDay, toDay })
      .groupBy('v.eventType')
      .orderBy('SUM(v.deliveryCount)', 'DESC');
    if (params.merchantId) {
      qb.andWhere('v.merchantId = :merchantId', { merchantId: params.merchantId });
    }

    const rows = await qb.getRawMany();
    return {
      from: fromDay,
      to: toDay,
      events: rows.map((row) => ({
        eventType: row.eventType,
        day: `${fromDay}..${toDay}`,
        deliveryCount: Number(row.deliveryCount),
        successCount: Number(row.successCount),
        failureCount: Number(row.failureCount),
      })),
    };
  }
}
