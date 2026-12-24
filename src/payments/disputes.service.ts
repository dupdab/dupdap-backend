import { Injectable, Logger, NotFoundException, BadRequestException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, Repository } from 'typeorm';
import { Payment, PaymentStatus } from './entities/payment.entity';
import { DisputeStatus, PaymentDispute } from './entities/payment-dispute.entity';
import { Cron } from '@nestjs/schedule';
import { AdminAlertService } from '../alerts/admin-alert.service';
import { AdminAlertType } from '../alerts/admin-alert.entity';
import { SettlementsService } from '../settlements/settlements.service';
import { EmailService } from '../email/email.service';

export const DISPUTE_RESOLVED_TEMPLATE = 'dispute-resolved';

/** Only payments with a completed settlement have something to contest. */
export const DISPUTABLE_PAYMENT_STATUSES: readonly PaymentStatus[] = [
  PaymentStatus.SETTLED,
  PaymentStatus.PARTIALLY_REFUNDED,
];

@Injectable()
export class DisputesService {
  private readonly logger = new Logger(DisputesService.name);

  constructor(@InjectRepository(PaymentDispute) private readonly disputes: Repository<PaymentDispute>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    private readonly adminAlerts: AdminAlertService,
    private readonly settlements: SettlementsService,
    @Optional() private readonly email?: EmailService) {}

  async raise(paymentId: string, merchantId: string | undefined, customerEmail: string | undefined, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A dispute reason is required');
    const payment = await this.payments.findOne({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (!merchantId && (!customerEmail || payment.customerEmail?.toLowerCase() !== customerEmail.toLowerCase())) throw new NotFoundException('Payment not found');
    if (merchantId && payment.merchantId !== merchantId) throw new NotFoundException('Payment not found');
    if (!DISPUTABLE_PAYMENT_STATUSES.includes(payment.status)) {
      throw new UnprocessableEntityException({
        code: 'DISPUTE_INVALID_STATUS',
        message: `Only ${DISPUTABLE_PAYMENT_STATUSES.join(' or ')} payments can be disputed; this payment is ${payment.status}`,
        paymentStatus: payment.status,
      });
    }
    const duplicate = await this.disputes.findOne({ where: { paymentId, status: DisputeStatus.OPEN } });
    if (duplicate) throw new BadRequestException('An open dispute already exists for this payment');
    const slaHours = Number(process.env.PAYMENT_DISPUTE_SLA_HOURS ?? 48);
    return this.disputes.save(this.disputes.create({ paymentId, merchantId: payment.merchantId, raisedBy: merchantId ?? customerEmail!, reason,
      slaDeadline: new Date(Date.now() + slaHours * 3600000), status: DisputeStatus.OPEN }));
  }
  queue() { return this.disputes.find({ where: [{ status: DisputeStatus.OPEN }, { status: DisputeStatus.UNDER_REVIEW }, { status: DisputeStatus.ESCALATED }], order: { slaDeadline: 'ASC' } }); }
  async review(id: string, adminId: string, status: DisputeStatus, resolution?: string) {
    const dispute = await this.disputes.findOne({ where: { id } });
    if (!dispute) throw new NotFoundException('Dispute not found');
    dispute.status = status; dispute.reviewedBy = adminId; dispute.resolution = resolution ?? null;
    if (status === DisputeStatus.RESOLVED) dispute.resolvedAt = new Date();
    const saved = await this.disputes.save(dispute);
    if (status === DisputeStatus.RESOLVED) {
      await this.settlements.resumeAfterDisputeResolution(dispute.paymentId);
      await this.notifyResolution(saved);
    }
    return saved;
  }

  /**
   * Emails the outcome of a resolved dispute to both the merchant and the
   * customer whose funds were held in escrow (#1208). Email failures are
   * logged and never undo the resolution.
   */
  private async notifyResolution(dispute: PaymentDispute): Promise<void> {
    if (!this.email) return;
    const payment = await this.payments.findOne({ where: { id: dispute.paymentId }, relations: ['merchant'] });
    if (!payment) return;

    const details = {
      subject: `Dispute resolved for payment ${payment.reference}`,
      reference: payment.reference,
      outcome: dispute.resolution ?? 'Resolved',
      refundAmountUsd: payment.refundAmountUsd ?? null,
      resolvedAt: (dispute.resolvedAt ?? new Date()).toISOString(),
    };
    const recipients: Array<{ to: string | undefined; name: string; audience: 'merchant' | 'customer' }> = [
      { to: payment.merchant?.email, name: payment.merchant?.businessName ?? 'there', audience: 'merchant' },
      { to: payment.customerEmail, name: 'there', audience: 'customer' },
    ];
    for (const { to, name, audience } of recipients) {
      if (!to) continue;
      try {
        await this.email.queue(to, DISPUTE_RESOLVED_TEMPLATE, { ...details, recipientName: name, audience }, payment.merchantId);
      } catch (err) {
        this.logger.error(`Failed to send dispute ${dispute.id} resolution email to ${audience}: ${(err as Error).message}`);
      }
    }
  }
  @Cron('0 */15 * * * *')
  async escalateOverdue() {
    const overdue = await this.disputes.find({ where: { status: DisputeStatus.OPEN, slaDeadline: LessThanOrEqual(new Date()) } });
    for (const dispute of overdue) {
      dispute.status = DisputeStatus.ESCALATED; await this.disputes.save(dispute);
      await this.adminAlerts.raise({ type: AdminAlertType.TRANSACTION_LIMIT, dedupeKey: `payment-dispute:${dispute.id}`,
        message: `Payment dispute ${dispute.id} exceeded its review SLA`, metadata: { disputeId: dispute.id, paymentId: dispute.paymentId }, thresholdValue: 1 });
    }
    return overdue.length;
  }
  async hasActiveDispute(paymentIds: string[]): Promise<boolean> {
    if (!paymentIds.length) return false;
    return (await this.disputes.createQueryBuilder('dispute').where('dispute.paymentId IN (:...paymentIds)', { paymentIds })
      .andWhere('dispute.status IN (:...statuses)', { statuses: [DisputeStatus.OPEN, DisputeStatus.UNDER_REVIEW, DisputeStatus.ESCALATED] }).getCount()) > 0;
  }
}
