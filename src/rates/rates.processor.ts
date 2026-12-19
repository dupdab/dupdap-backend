import { Processor, Process, InjectQueue } from '@nestjs/bull';
import { Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bull';
import { RatesService } from './rates.service';
import { CronJobService } from '../cron/cron-job.service';

export const RATES_QUEUE = 'rates';
export const FETCH_RATE_JOB = 'fetch-rate';

const MAX_CONSECUTIVE_401_FAILURES = 3;

@Processor(RATES_QUEUE)
export class RatesProcessor implements OnModuleInit {
  private readonly logger = new Logger(RatesProcessor.name);
  private consecutive401Failures = 0;

  constructor(
    private readonly ratesService: RatesService,
    @InjectQueue(RATES_QUEUE) private readonly ratesQueue: Queue,
    private readonly cronJobService: CronJobService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ratesQueue.add(
      FETCH_RATE_JOB,
      {},
      {
        repeat: { every: 30_000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
  }

  @Process(FETCH_RATE_JOB)
  async handleFetchRate(_job: Job): Promise<void> {
    await this.cronJobService.run('fetch-exchange-rate', async () => {
      try {
        await this.ratesService.fetchAndCache();
        this.consecutive401Failures = 0;
      } catch (err) {
        if (this.isUnauthorizedError(err)) {
          await this.handleUnauthorized(err as Error);
          return;
        }
        // Log WARN only — do NOT evict Redis so last known rate stays alive
        this.logger.warn(`fetch-rate failed: ${(err as Error).message}`);
      }
    });
  }

  private isUnauthorizedError(err: unknown): boolean {
    const e = err as { status?: number; statusCode?: number; response?: { status?: number } };
    return (
      e?.status === 401 ||
      e?.statusCode === 401 ||
      e?.response?.status === 401
    );
  }

  private async handleUnauthorized(err: Error): Promise<void> {
    this.logger.warn(`fetch-rate unauthorized (401): ${err.message} — reloading API key`);

    // Reload the API key from RuntimeConfig (updatable without restart) and retry once.
    try {
      await this.ratesService.reloadApiKey?.();
      await this.ratesService.fetchAndCache();
      this.consecutive401Failures = 0;
      return;
    } catch (retryErr) {
      if (!this.isUnauthorizedError(retryErr)) {
        this.logger.warn(`fetch-rate retry failed: ${(retryErr as Error).message}`);
        return;
      }
    }

    this.consecutive401Failures += 1;
    if (this.consecutive401Failures >= MAX_CONSECUTIVE_401_FAILURES) {
      this.logger.error(
        `fetch-rate failed with 401 ${this.consecutive401Failures} consecutive times — admin alert: rate API key may be invalid or rotated`,
      );
      this.consecutive401Failures = 0;
    }
  }
}
