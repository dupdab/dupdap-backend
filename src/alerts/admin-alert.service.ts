import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import axios from 'axios';
import { Repository } from 'typeorm';
import { AdminAlert, AdminAlertStatus, AdminAlertType } from './admin-alert.entity';

interface RaiseAlertInput {
  type: AdminAlertType;
  dedupeKey: string;
  /** Merchant the alert is scoped to. Included in the dedup key so the same alert type for different merchants fires independently (#1254). */
  merchantId?: string | null;
  message: string;
  metadata?: Record<string, unknown>;
  thresholdValue: number;
  cooldownMs?: number;
}

@Injectable()
export class AdminAlertService {
  private readonly logger = new Logger(AdminAlertService.name);

  constructor(
    @InjectRepository(AdminAlert)
    private readonly adminAlertRepo: Repository<AdminAlert>,
    private readonly config: ConfigService,
  ) {}

  async raise(input: RaiseAlertInput): Promise<AdminAlert | null> {
    if (!this.meetsThreshold(input.type, input.thresholdValue)) {
      return null;
    }

    const now = new Date();
    // Dedup key is scoped per merchant (#1254): {type}:{merchantId}:{dedupeKey}.
    // Without a merchant scope (global alerts), fall back to the raw dedupe key
    // so existing rows keep matching.
    const dedupeKey = input.merchantId
      ? `${input.type}:${input.merchantId}:${input.dedupeKey}`
      : input.dedupeKey;
    const existing = await this.adminAlertRepo.findOne({
      where: {
        type: input.type,
        dedupeKey,
      },
    });

    if (existing) {
      existing.message = input.message;
      existing.metadata = input.metadata ?? null;
      existing.thresholdValue = input.thresholdValue;
      existing.occurrenceCount += 1;

      if (this.isCoolingDown(existing, now, input.cooldownMs)) {
        return this.adminAlertRepo.save(existing);
      }

      existing.status = AdminAlertStatus.OPEN;
      existing.acknowledgedAt = null;
      existing.acknowledgedBy = null;
      existing.lastNotifiedAt = now;

      const saved = await this.adminAlertRepo.save(existing);
      await this.notify(saved);
      return saved;
    }

    const created = this.adminAlertRepo.create({
      type: input.type,
      dedupeKey,
      message: input.message,
      metadata: input.metadata ?? null,
      thresholdValue: input.thresholdValue,
      occurrenceCount: 1,
      lastNotifiedAt: now,
      status: AdminAlertStatus.OPEN,
      acknowledgedAt: null,
      acknowledgedBy: null,
    });

    const saved = await this.adminAlertRepo.save(created);
    await this.notify(saved);
    return saved;
  }

  async list(): Promise<AdminAlert[]> {
    return this.adminAlertRepo.find({
      order: {
        updatedAt: 'DESC',
      },
    });
  }

  /**
   * Fire-and-forget alert used by AdminService (backup restore verification).
   * Maps onto the deduplicated raise() pipeline.
   */
  async sendAlert(input: {
    severity: string;
    title: string;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.raise({
      type: AdminAlertType.BACKUP_FAILURE,
      dedupeKey: `backup-restore:${input.title}`,
      message: `${input.title}: ${input.message}`,
      metadata: input.metadata,
      thresholdValue: 1,
    });
  }

  async acknowledge(id: string, adminId: string | null): Promise<AdminAlert> {
    const alert = await this.adminAlertRepo.findOne({ where: { id } });
    if (!alert) {
      throw new NotFoundException(`AdminAlert ${id} not found`);
    }

    alert.status = AdminAlertStatus.ACKNOWLEDGED;
    alert.acknowledgedAt = new Date();
    alert.acknowledgedBy = adminId;
    return this.adminAlertRepo.save(alert);
  }

  async resolve(id: string, adminId: string | null): Promise<AdminAlert> {
    const alert = await this.adminAlertRepo.findOne({ where: { id } });
    if (!alert) {
      throw new NotFoundException(`AdminAlert ${id} not found`);
    }

    alert.status = AdminAlertStatus.RESOLVED;
    alert.resolvedAt = new Date();
    alert.resolvedBy = adminId;
    return this.adminAlertRepo.save(alert);
  }

  /** Age of an alert in milliseconds since creation. */
  getAlertAgeMs(alert: AdminAlert, now: Date = new Date()): number {
    return now.getTime() - new Date(alert.createdAt).getTime();
  }

  /** Whether an OPEN alert is overdue (older than threshold, default 60 min). */
  isOverdue(alert: AdminAlert, now: Date = new Date()): boolean {
    if (alert.status !== AdminAlertStatus.OPEN) {
      return false;
    }
    const thresholdMs = this.getNumberEnv('ADMIN_ALERT_OVERDUE_MINUTES', 60) * 60_000;
    return this.getAlertAgeMs(alert, now) > thresholdMs;
  }

  /**
   * Re-notify for overdue open alerts so they escalate instead of
   * accumulating silently. Returns the number of escalated alerts.
   */
  async escalateOverdueAlerts(): Promise<number> {
    const openAlerts = await this.adminAlertRepo.find({
      where: { status: AdminAlertStatus.OPEN },
    });
    const now = new Date();
    let escalated = 0;
    for (const alert of openAlerts) {
      if (this.isOverdue(alert, now)) {
        alert.lastNotifiedAt = now;
        await this.adminAlertRepo.save(alert);
        await this.notify(alert);
        escalated += 1;
      }
    }
    if (escalated > 0) {
      this.logger.warn(`Escalated ${escalated} overdue open admin alerts`);
    }
    return escalated;
  }

  /** Count open alerts grouped for the `admin_alerts_open` Prometheus metric. */
  async countOpenAlertsByType(): Promise<Record<string, number>> {
    const openAlerts = await this.adminAlertRepo.find({
      where: { status: AdminAlertStatus.OPEN },
    });
    const counts: Record<string, number> = {};
    for (const alert of openAlerts) {
      counts[alert.type] = (counts[alert.type] ?? 0) + 1;
    }
    return counts;
  }

  private meetsThreshold(type: AdminAlertType, value: number): boolean {
    if (type === AdminAlertType.STELLAR_MONITOR) {
      return value >= this.getNumberEnv('ADMIN_ALERT_STELLAR_FAILURE_THRESHOLD', 1);
    }

    return value >= this.getNumberEnv('ADMIN_ALERT_FAILURE_THRESHOLD', 1);
  }

  private isCoolingDown(alert: AdminAlert, now: Date, cooldownMs?: number): boolean {
    if (!alert.lastNotifiedAt) {
      return false;
    }

    const effectiveCooldownMs =
      cooldownMs ?? this.getNumberEnv('ADMIN_ALERT_COOLDOWN_MINUTES', 30) * 60_000;
    return now.getTime() - alert.lastNotifiedAt.getTime() < effectiveCooldownMs;
  }

  private async notify(alert: AdminAlert): Promise<void> {
    await Promise.allSettled([this.notifySlack(alert), this.notifyEmail(alert)]);
  }

  private async notifySlack(alert: AdminAlert): Promise<void> {
    const webhookUrl = this.config.get<string>('ADMIN_ALERT_SLACK_WEBHOOK_URL');
    if (!webhookUrl) {
      return;
    }

    const response = await axios.post(
      webhookUrl,
      {
        text: `[${alert.type}] ${alert.message}`,
      },
      {
        headers: { 'Content-Type': 'application/json' },
        validateStatus: () => true,
      },
    );

    if (response.status >= 400) {
      this.logger.warn(`Slack alert delivery failed with HTTP ${response.status}`);
    }
  }

  private async notifyEmail(alert: AdminAlert): Promise<void> {
    const emailRecipient = this.config.get<string>('ADMIN_ALERT_EMAIL');
    const zeptoApiKey = this.config.get<string>('ZEPTOMAIL_API_KEY');
    const zeptoFromEmail = this.config.get<string>('ZEPTOMAIL_FROM_EMAIL');

    if (!emailRecipient || !zeptoApiKey || !zeptoFromEmail) {
      return;
    }

    const response = await axios.post(
      'https://api.zeptomail.com/v1.1/email',
      {
        from: {
          address: zeptoFromEmail,
        },
        to: [
          {
            email_address: {
              address: emailRecipient,
            },
          },
        ],
        subject: `[Admin Alert] ${alert.type}`,
        htmlbody: `<p>${alert.message}</p><pre>${JSON.stringify(
          alert.metadata ?? {},
          null,
          2,
        )}</pre>`,
      },
      {
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          authorization: zeptoApiKey,
        },
        validateStatus: () => true,
      },
    );

    if (response.status >= 400) {
      this.logger.warn(`Email alert delivery failed with HTTP ${response.status}`);
    }
  }

  private getNumberEnv(name: string, fallback: number): number {
    const value = this.config.get<string>(name);
    return value ? Number(value) : fallback;
  }
}
