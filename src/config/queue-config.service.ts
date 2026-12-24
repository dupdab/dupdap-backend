import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

/**
 * Centralised queue/retry configuration.
 *
 * Env var names intentionally match the README's "Queues & retries" section
 * and `.env.example` so operators tuning retry behaviour get the effect they
 * expect. Hardcoded defaults are used when a var is unset.
 */
@Injectable()
export class QueueConfigService {
  constructor(private readonly configService: ConfigService) {}

  private parseCsvToMillis(value: string): number[] {
    return value
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0);
  }

  get webhookRetrySchedule(): number[] {
    return this.parseCsvToMillis(
      this.configService.get<string>(
        "WEBHOOK_RETRY_DELAYS_MS",
        "60000,300000,1800000,7200000,43200000",
      ),
    );
  }

  get webhookMaxRetries(): number {
    return Number(this.configService.get<number>("WEBHOOK_RETRY_COUNT", 5));
  }

  get emailRetryDelay(): number {
    return Number(this.configService.get<number>("EMAIL_RETRY_DELAYS_MS", 300000));
  }

  get emailMaxRetries(): number {
    return Number(this.configService.get<number>("EMAIL_RETRY_COUNT", 1));
  }

  /** Global cap on outbound SMS per minute, to bound Twilio spend. */
  get smsRateLimitPerMinute(): number {
    return Number(this.configService.get<number>("SMS_RATE_LIMIT_PER_MINUTE", 30));
  }

  get settlementRetryDelays(): number[] {
    return this.parseCsvToMillis(
      this.configService.get<string>(
        "SETTLEMENT_RETRY_DELAYS_MS",
        "60000,300000,1800000",
      ),
    );
  }

  get settlementMaxRetries(): number {
    return Number(this.configService.get<number>("SETTLEMENT_RETRY_COUNT", 3));
  }

  get stellarMonitorRetryDelay(): number {
    return Number(this.configService.get<number>("STELLAR_MONITOR_RETRY_DELAYS_MS", 0));
  }

  get stellarMonitorMaxRetries(): number {
    return Number(this.configService.get<number>("STELLAR_MONITOR_RETRY_COUNT", 0));
  }

  /**
   * Bull stalled-job detection settings per queue.
   *
   * `stalledInterval` is how often Bull checks for stalled jobs (ms) and
   * `maxStalledCount` is how many times a job may stall before it is failed
   * instead of requeued. Long-running settlement jobs get a generous interval
   * so they are not falsely detected as stalled.
   */
  get stalledJobSettings(): Record<string, { stalledInterval: number; maxStalledCount: number }> {
    return {
      settlement: {
        stalledInterval: Number(
          this.configService.get<number>("SETTLEMENT_STALLED_INTERVAL_MS", 60000),
        ),
        maxStalledCount: Number(
          this.configService.get<number>("SETTLEMENT_MAX_STALLED_COUNT", 1),
        ),
      },
      "webhook-delivery": {
        stalledInterval: Number(
          this.configService.get<number>("WEBHOOK_STALLED_INTERVAL_MS", 10000),
        ),
        maxStalledCount: Number(
          this.configService.get<number>("WEBHOOK_MAX_STALLED_COUNT", 3),
        ),
      },
    };
  }

  /** Stalled-job settings for a single queue, falling back to Bull defaults. */
  getStalledJobSettings(queueName: string): { stalledInterval: number; maxStalledCount: number } {
    return (
      this.stalledJobSettings[queueName] ?? {
        stalledInterval: Number(this.configService.get<number>("QUEUE_STALLED_INTERVAL_MS", 30000)),
        maxStalledCount: Number(this.configService.get<number>("QUEUE_MAX_STALLED_COUNT", 1)),
      }
    );
  }
}
