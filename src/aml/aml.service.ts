import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import Big from 'big.js';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository, MoreThanOrEqual, LessThanOrEqual, In } from 'typeorm';
import { AmlFlag, AmlFlagReason, AmlFlagStatus } from './entities/aml-flag.entity';
import { Payment } from '../payments/entities/payment.entity';
import { EmailService } from '../email/email.service';
import { Cron } from '@nestjs/schedule';
import { MetricsService } from '../prometheus/metrics.service';
import { flagAgeBucket, parseList, pickReviewer } from './aml-reviewer-assignment';
import { sumRefundedUsd } from './aml-refund-velocity';
import { netAmountUsd } from './aml-net-amount';
import { isBlockedAddress, loadBlockedAddresses, SANCTIONED_ADDRESS_CODE } from './aml-address-blocklist';

const HIGH_VALUE_THRESHOLD_USD = 10_000;
const HIGH_VELOCITY_LIMIT = 50;
const VELOCITY_WINDOW_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AmlService {
  private readonly logger = new Logger(AmlService.name);

  constructor(
    @InjectRepository(AmlFlag)
    private amlRepo: Repository<AmlFlag>,
    @InjectRepository(Payment)
    private paymentsRepo: Repository<Payment>,
    private readonly email: EmailService,
    private readonly configService: ConfigService,
    @Optional()
    private readonly metrics: MetricsService,
  ) {}

  async checkAndFlag(payment: Payment): Promise<void> {
    const netUsd = netAmountUsd(payment);
    if (netUsd.gte(HIGH_VALUE_THRESHOLD_USD)) {
      await this.createFlag(payment.merchantId, payment.id, AmlFlagReason.HIGH_VALUE, {
        amountUsd: payment.amountUsd,
        netAmountUsd: netUsd.toString(),
      });
    }

    // Rolling 24h window (not UTC midnight) so a burst straddling midnight is
    // still counted together. Equivalent to createdAt >= NOW() - INTERVAL '24 hours'.
    const windowStart = new Date(Date.now() - VELOCITY_WINDOW_MS);

    const rollingCount = await this.paymentsRepo.count({
      where: { merchantId: payment.merchantId, createdAt: MoreThanOrEqual(windowStart) },
    });

    if (rollingCount > HIGH_VELOCITY_LIMIT) {
      await this.createFlag(payment.merchantId, payment.id, AmlFlagReason.HIGH_VELOCITY, {
        rollingCount,
      });
    }
  }

  /** Refund velocity: sums refunds to the same customer wallet in the rolling 24h window; call after the refund is saved. */
  async checkRefund(payment: Payment): Promise<void> {
    if (!payment.customerWalletAddress) return;
    const windowStart = new Date(Date.now() - VELOCITY_WINDOW_MS);
    const refunded = await this.paymentsRepo.find({
      where: { customerWalletAddress: payment.customerWalletAddress, refundedAt: MoreThanOrEqual(windowStart) },
    });
    const total = sumRefundedUsd(refunded);
    if (total.gte(HIGH_VALUE_THRESHOLD_USD)) {
      await this.createFlag(payment.merchantId, payment.id, AmlFlagReason.HIGH_VELOCITY, {
        refundedTotalUsd24h: total.toString(),
        refundCount: refunded.length,
      });
    }
  }

  /** Throws 403 with code SANCTIONED_ADDRESS if the wallet is on the configured blocklist. */
  assertAddressAllowed(address: string | null | undefined): void {
    const blocked = loadBlockedAddresses((k) => this.configService.get<string>(k));
    if (isBlockedAddress(blocked, address)) {
      this.logger.warn('Payment rejected: wallet address is on the AML blocklist');
      throw new ForbiddenException({ code: SANCTIONED_ADDRESS_CODE, message: 'Wallet address is blocked' });
    }
  }

  private async createFlag(
    merchantId: string,
    paymentId: string,
    reason: AmlFlagReason,
    metadata: Record<string, any>,
  ): Promise<void> {
    const configuredSla = Number(this.configService.get<string>('AML_SLA_HOURS') ?? 24);
    const slaHours = Number.isFinite(configuredSla) && configuredSla > 0 ? configuredSla : 24;
    const slaDeadline = new Date(Date.now() + slaHours * 60 * 60 * 1000);
    const reviewers = parseList(this.configService.get<string>('AML_REVIEWERS'));
    const assignedTo = pickReviewer(reviewers, reviewers.length ? await this.amlRepo.count() : 0);
    const flag = this.amlRepo.create({ merchantId, paymentId, reason, metadata, slaDeadline, assignedTo });
    await this.amlRepo.save(flag);
    this.logger.warn(`AML flag created: ${reason} for merchant ${merchantId}`);

    // Use the same config key as AdminAlertService (src/alerts/admin-alert.service.ts)
    // so AML alerts actually send in environments configured per .env.example / README.
    const adminEmail = this.configService.get<string>('ADMIN_ALERT_EMAIL');
    if (adminEmail) {
      await this.email.queue(adminEmail, 'aml-alert', {
        subject: `[AML Alert] New flag: ${reason}`,
        reason,
        merchantId,
        paymentId,
        metadata,
      });
    } else {
      this.logger.warn(
        `ADMIN_ALERT_EMAIL is not configured — skipping AML alert email for flag ${reason} (merchant ${merchantId})`,
      );
    }
  }

  async findAll(page = 1, limit = 20) {
    const [flags, total] = await this.amlRepo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { flags, total, page, limit };
  }

  async findPending(page = 1, limit = 20) {
    const [flags, total] = await this.amlRepo.findAndCount({
      where: { status: AmlFlagStatus.PENDING },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { flags, total, page, limit };
  }

  async findReviewQueue(page = 1, limit = 20) {
    const [flags, total] = await this.amlRepo.findAndCount({
      where: { status: In([AmlFlagStatus.PENDING, AmlFlagStatus.ESCALATED]) },
      order: { slaDeadline: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { flags, total, page, limit };
  }

  async review(id: string, status: AmlFlagStatus, reviewedBy: string, note?: string): Promise<AmlFlag> {
    const flag = await this.amlRepo.findOne({ where: { id } });
    if (!flag) throw new NotFoundException(`AML flag ${id} not found`);

    flag.status = status;
    flag.reviewedBy = reviewedBy;
    flag.reviewedAt = new Date();
    flag.reviewNote = note ?? null;
    return this.amlRepo.save(flag);
  }

  @Cron('0 */15 * * * *')
  async escalateOverdue(): Promise<number> {
    const now = new Date();
    const overdue = await this.amlRepo.find({
      where: { status: AmlFlagStatus.PENDING, slaDeadline: LessThanOrEqual(now) },
    });
    let count = 0;
    for (const flag of overdue) {
      flag.status = AmlFlagStatus.ESCALATED;
      flag.escalatedAt = now;
      flag.assignedTo = this.configService.get<string>('AML_SUPERVISOR') || flag.assignedTo;
      await this.amlRepo.save(flag);
      count++;
      const adminEmail = this.configService.get<string>('SUPERADMIN_EMAIL') || this.configService.get<string>('ADMIN_ALERT_EMAIL');
      if (adminEmail) {
        await this.email.queue(adminEmail, 'aml-alert', {
          subject: `[AML Escalation] Flag overdue: ${flag.reason}`,
          reason: flag.reason,
          merchantId: flag.merchantId,
          paymentId: flag.paymentId,
          slaDeadline: flag.slaDeadline,
        });
      }
    }
    return count;
  }

  @Cron('*/30 * * * * *')
  async updateMetrics(): Promise<void> {
    const openCount = await this.amlRepo.count({ where: [
      { status: AmlFlagStatus.PENDING }, { status: AmlFlagStatus.ESCALATED },
    ] });
    const resolved = await this.amlRepo.createQueryBuilder('flag')
      .select('AVG(EXTRACT(EPOCH FROM (flag.reviewedAt - flag.createdAt)))', 'average')
      .where('flag.status = :status AND flag.reviewedAt IS NOT NULL', { status: AmlFlagStatus.CLEARED })
      .getRawOne();
    this.metrics?.openAmlFlags.set(openCount);
    this.metrics?.amlResolutionTimeSeconds.set(Number(resolved?.average ?? 0));
  }
  /** Unreviewed (pending/escalated) flag counts with age buckets for the admin dashboard. */
  async getUnreviewedSummary() {
    const flags = await this.amlRepo.find({ where: { status: In([AmlFlagStatus.PENDING, AmlFlagStatus.ESCALATED]) } });
    const now = new Date();
    const buckets = { fresh: 0, aging: 0, stale: 0 };
    for (const f of flags) buckets[flagAgeBucket(f.createdAt, now)]++;
    return { total: flags.length, ...buckets };
  }

  async findByMerchant(merchantId: string) {
    return this.amlRepo.find({ where: { merchantId }, order: { createdAt: 'DESC' } });
  }
}
