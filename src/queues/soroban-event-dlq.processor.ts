import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { DEFAULT_QUEUE_JOB, QUEUE_NAMES } from './queue.constants';
import { BaseQueueProcessor, QueueDispatchPayload } from './base-queue.processor';

@Processor(QUEUE_NAMES.sorobanEventDlq)
export class SorobanEventDlqProcessor extends BaseQueueProcessor {
  constructor() {
    super(SorobanEventDlqProcessor.name);
  }

  @Process(DEFAULT_QUEUE_JOB)
  handle(job: Job<QueueDispatchPayload>): void {
    this.logJob(job);
  }
}
