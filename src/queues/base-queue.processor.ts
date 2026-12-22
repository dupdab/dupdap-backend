import { Logger } from '@nestjs/common';
import type { Job } from 'bull';

export interface QueueDispatchPayload {
  type?: string;
  payload?: Record<string, unknown>;
  settlementId?: string;
  paymentId?: string;
}

export abstract class BaseQueueProcessor {
  protected readonly logger: Logger;

  protected constructor(name: string) {
    this.logger = new Logger(name);
  }

  protected logJob(job: Job<QueueDispatchPayload>): void {
    this.logger.debug(
      `Processed queue="${job.queue.name}" job="${job.name}" id="${job.id}" type="${job.data?.type ?? 'unknown'}"`,
    );
  }
}
