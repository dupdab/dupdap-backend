import { Process, Processor } from '@nestjs/bull';
import { Inject, forwardRef } from '@nestjs/common';
import type { Job } from 'bull';
import { StellarMonitorService } from '../stellar/stellar-monitor.service';
import { DEFAULT_QUEUE_JOB, QUEUE_NAMES } from './queue.constants';
import { BaseQueueProcessor, QueueDispatchPayload } from './base-queue.processor';

@Processor(QUEUE_NAMES.stellarMonitor)
export class StellarMonitorQueueProcessor extends BaseQueueProcessor {
  constructor(
    @Inject(forwardRef(() => StellarMonitorService))
    private readonly stellarMonitor: StellarMonitorService,
  ) {
    super(StellarMonitorQueueProcessor.name);
  }

  @Process('scan')
  async handleScan(job: Job): Promise<void> {
    const start = Date.now();
    this.logger.log(`Stellar monitor job #${job.id} started`);
    await this.stellarMonitor.scanPendingPayments();
    this.logger.log(`Stellar monitor job #${job.id} done in ${Date.now() - start}ms`);
  }

  @Process(DEFAULT_QUEUE_JOB)
  handle(job: Job<QueueDispatchPayload>): void {
    this.logJob(job);
  }
}
