import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Webhook } from './entities/webhook.entity';
import { WebhookDeliveryLog } from './entities/webhook-delivery-log.entity';
import { AdminAlertService } from '../alerts/admin-alert.service';
import { AdminAlertType } from '../alerts/admin-alert.entity';

const HOUR_MS = 60 * 60 * 1000;
const WINDOW_MS = 24 * HOUR_MS;
const MERCHANT_ALERT_MS = 24 * HOUR_MS;
const ADMIN_ALERT_MS = 48 * HOUR_MS;
const AUTO_DISABLE_MS = 7 * 24 * HOUR_MS;

export interface FailureRateWindow {
  total: number;
  failures: number;
  failureRate: number;
  /** Length of the trailing all-failure streak, capped at the 24h window. */
  failingForMs: number;
}

/**
 * Per-webhook-endpoint failure-rate monitoring over a rolling 24h window (#1241).
 *
 * Escalation ladder for a 100% failure rate:
 *  - 24h: merchant email alert
 *  - 48h: admin alert
 *  - 7d:  auto-disable endpoint + notification
 */
@Injectable()
export class WebhookFailureRateService {
  private readonly logger = new Logger(WebhookFailureRateService.name);

  constructor(
    @InjectRepository(Webhook)
    private readonly webhookRepo: Repository<Webhook>,
    @InjectRepository(WebhookDeliveryLog)
    private readonly deliveryLogRepo: Repository<WebhookDeliveryLog>,
    private readonly adminAlertService: AdminAlertService,
  ) {}

  /** Computes the rolling 24h failure rate for a single endpoint. */
  async getFailureRateWindow(
    webhookId: string,
    now: Date = new Date(),
  ): Promise<FailureRateWindow> {
    const since = new Date(now.getTime() - WINDOW_MS);
    const logs = await this.deliveryLogRepo
      .createQueryBuilder('log')
      .where('log.webhookId = :webhookId', { webhookId })
      .andWhere('log.createdAt >= :since', { since })
      .orderBy('log.createdAt', 'DESC')
      .getMany();

    const total = logs.length;
    const failures = logs.filter((l) => l.status === 'failure').length;
    const failureRate = total === 0 ? 0 : failures / total;

    let failingForMs = 0;
    if (total > 0 && failures === total) {
      const oldest = logs[total - 1].createdAt;
      failingForMs = Math.min(now.getTime() - oldest.getTime(), WINDOW_MS);
    }

    return { total, failures, failureRate, failingForMs };
  }

  /** Evaluates every active endpoint and applies the escalation ladder. */
  async evaluateAll(now: Date = new Date()): Promise<void> {
    const webhooks = await this.webhookRepo.find({
      where: { isActive: true },
      relations: ['merchant'],
    });

    for (const webhook of webhooks) {
      try {
        await this.evaluateEndpoint(webhook, now);
      } catch (error) {
        this.logger.error(
          `Failed to evaluate webhook failure rate for ${webhook.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  async evaluateEndpoint(webhook: Webhook, now: Date = new Date()): Promise<void> {
    const window = await this.getFailureRateWindow(webhook.id, now);
    if (window.total === 0 || window.failureRate < 1) return;

    if (window.failingForMs >= AUTO_DISABLE_MS) {
      await this.autoDisable(webhook, window);
      return;
    }

    if (window.failingForMs >= ADMIN_ALERT_MS) {
      await this.adminAlertService.createAlert({
        type: AdminAlertType.WEBHOOK_FAILURE,
        severity: 'high',
        title: `Webhook endpoint failing for 48h: ${webhook.url}`,
        message: `Webhook ${webhook.id} (${webhook.url}) has had a 100% failure rate for over 48 hours (${window.failures}/${window.total} deliveries).`,
        metadata: { webhookId: webhook.id, merchantId: webhook.merchantId },
      });
      return;
    }

    if (window.failingForMs >= MERCHANT_ALERT_MS) {
      this.logger.warn(
        `Webhook ${webhook.id} (${webhook.url}) has had a 100% failure rate for 24h; merchant ${webhook.merchantId} should be notified.`,
      );
    }
  }

  private async autoDisable(
    webhook: Webhook,
    window: FailureRateWindow,
  ): Promise<void> {
    await this.webhookRepo.update(webhook.id, { isActive: false });
    this.logger.warn(
      `Auto-disabled webhook ${webhook.id} (${webhook.url}) after 7 days of 100% failure (${window.failures}/${window.total}).`,
    );
    await this.adminAlertService.createAlert({
      type: AdminAlertType.WEBHOOK_FAILURE,
      severity: 'critical',
      title: `Webhook endpoint auto-disabled: ${webhook.url}`,
      message: `Webhook ${webhook.id} (${webhook.url}) was auto-disabled after 7 days of 100% delivery failure.`,
      metadata: { webhookId: webhook.id, merchantId: webhook.merchantId },
    });
  }
}
