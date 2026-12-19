import { Injectable, Logger, NotImplementedException } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bull";
import { Queue } from "bull";
import { randomUUID } from "crypto";
import * as Handlebars from "handlebars";
import {
  EMAIL_DELIVERY_JOB,
  EMAIL_DELIVERY_QUEUE,
  SMS_DELIVERY_JOB,
  SMS_DELIVERY_QUEUE,
} from "../queues/queue.constants";
import { QueueConfigService } from "../config/queue-config.service";
import { SmsJobPayload } from "./sms.processor";

export interface EmailJobPayload {
  recipient: string;
  subject: string;
  text?: string;
  html?: string;
  messageId?: string;
}

export interface MerchantPaymentConfirmedPayload {
  merchantEmail: string;
  merchantName?: string;
  paymentId: string;
  reference?: string;
  amountUsd?: string | number;
  amountUsdc?: string | number;
}

/**
 * Raw Handlebars source for every notification email template.
 * Compiled once at module initialization (see `compileEmailTemplates`).
 */
const EMAIL_TEMPLATE_SOURCES: Record<string, string> = {
  merchantPaymentConfirmed:
    "Hello {{merchantName}},\n\n" +
    "Payment {{reference}} for {{amount}} USDC has been confirmed.\n\n" +
    "— Dupdap",
};

export type CompiledEmailTemplates = Record<
  keyof typeof EMAIL_TEMPLATE_SOURCES,
  HandlebarsTemplateDelegate
>;

/**
 * Compile all email templates once. Throws if any template fails to compile
 * so the module fails fast at startup rather than on the first send.
 */
export function compileEmailTemplates(
  sources: Record<string, string> = EMAIL_TEMPLATE_SOURCES,
): CompiledEmailTemplates {
  const compiled: Record<string, HandlebarsTemplateDelegate> = {};
  for (const [name, source] of Object.entries(sources)) {
    try {
      compiled[name] = Handlebars.compile(source);
    } catch (err) {
      throw new Error(
        `Failed to compile email template "${name}": ${(err as Error).message}`,
      );
    }
  }
  return compiled as CompiledEmailTemplates;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly emailTemplates: CompiledEmailTemplates;

  constructor(
    @InjectQueue(EMAIL_DELIVERY_QUEUE) private readonly emailQueue: Queue,
    @InjectQueue(SMS_DELIVERY_QUEUE) private readonly smsQueue: Queue,
    private readonly queueConfig: QueueConfigService,
  ) {
    // Pre-compile templates at module initialization; throws on invalid source.
    this.emailTemplates = compileEmailTemplates();
  }

  async enqueueEmail(payload: EmailJobPayload): Promise<void> {
    const messageId = payload.messageId ?? randomUUID();
    await this.emailQueue.add(
      EMAIL_DELIVERY_JOB,
      { ...payload, messageId },
      {
        attempts: this.queueConfig.emailMaxRetries + 1,
        backoff: { type: "fixed", delay: this.queueConfig.emailRetryDelay },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
  }

  /**
   * Notify a merchant that one of their payments was confirmed.
   * Callers are responsible for honouring the merchant's
   * `paymentConfirmedEmailEnabled` preference before calling this.
   */
  async notifyMerchant(payload: MerchantPaymentConfirmedPayload): Promise<void> {
    const amount = payload.amountUsd ?? payload.amountUsdc ?? "0";
    const reference = payload.reference ?? payload.paymentId;

    const text = this.emailTemplates.merchantPaymentConfirmed({
      merchantName: payload.merchantName ?? "there",
      reference,
      amount,
    });

    await this.enqueueEmail({
      recipient: payload.merchantEmail,
      subject: `Payment ${reference} confirmed`,
      text,
    });
  }

  /**
   * SMS delivery is not implemented yet (see #1279). Rather than silently
   * enqueueing jobs that the SMS processor drops, fail loudly so callers
   * and operators know SMS notifications are unavailable.
   *
   * TODO(#1279): implement SMS delivery via Twilio or Africa's Talking and
   * re-enable enqueueing here.
   */
  async enqueueSms(payload: SmsJobPayload): Promise<void> {
    this.logger.warn(
      `SMS notification requested for ${payload.to} but SMS delivery is not implemented (#1279); dropping.`,
    );
    throw new NotImplementedException(
      "SMS notifications are not implemented yet (#1279)",
    );
  }
}
