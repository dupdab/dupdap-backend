import { Injectable, Inject, forwardRef, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { NotificationService } from '../notifications/notification.service';
import { SorobanEventIndexer } from '../stellar/soroban-event-indexer.service';
import { SettlementsService } from '../settlements/settlements.service';
import { UptimeHeartbeatService } from './uptime-heartbeat.service';
import { QueueMetricsService } from '../queues/queue-metrics.service';

export interface JobSchedule {
  schedule: string;
  nextRun?: Date;
}

@Injectable()
export class CronJobRegistry {
  private readonly logger = new Logger(CronJobRegistry.name);
  private readonly jobs: Map<string, () => Promise<void>> = new Map();
  private readonly schedules: Map<string, string> = new Map();

  constructor(
    @Inject(forwardRef(() => NotificationService))
    private notificationService?: NotificationService,
    @Inject(forwardRef(() => SorobanEventIndexer))
    private sorobanIndexer?: SorobanEventIndexer,
    @Inject(forwardRef(() => SettlementsService))
    private settlementsService?: SettlementsService,
    private uptimeHeartbeat?: UptimeHeartbeatService,
    private queueMetrics?: QueueMetricsService,
  ) {
    this.setupJobs();
  }

  private registerJob(name: string, fn: () => Promise<void>, schedule: string): void {
    if (this.jobs.has(name)) {
      throw new Error(`Duplicate cron job name: ${name}`);
    }
    this.jobs.set(name, fn);
    this.schedules.set(name, schedule);
  }

  private setupJobs(): void {
    if (this.notificationService) {
      this.registerJob(
        'notification-purge',
        () => this.notificationService!.purgeOldNotifications(),
        '0 0 * * *',
      );
    }
    if (this.sorobanIndexer) {
      this.registerJob(
        'soroban-event-indexer',
        () => this.sorobanIndexer!.pollEvents(),
        '*/5 * * * *',
      );
    }
    if (this.settlementsService) {
      this.registerJob(
        'batch-small-confirmed-payments',
        () => this.settlementsService!.batchSmallConfirmedPayments(),
        '*/10 * * * *',
      );
    }
    if (this.uptimeHeartbeat) {
      this.registerJob(
        'uptime-heartbeat',
        () => this.uptimeHeartbeat!.ping(),
        '* * * * *',
      );
    }
    if (this.queueMetrics) {
      this.registerJob(
        'queue-metrics-check',
        () => this.queueMetrics!.checkThresholds(),
        '*/5 * * * *',
      );
    }
  }

  getRegisteredJobs(): string[] {
    const availableJobs = Array.from(this.jobs.keys());
    if (availableJobs.length === 0) {
      this.logger.warn(
        'No jobs registered in CronJobRegistry; all job dependencies were unavailable',
      );
    }
    return availableJobs;
  }

  getJobSchedules(): Map<string, JobSchedule> {
    const result = new Map<string, JobSchedule>();
    for (const jobName of this.jobs.keys()) {
      const schedule = this.schedules.get(jobName) ?? 'unknown';
      let nextRun: Date | undefined;
      try {
        nextRun = CronExpression.from(schedule).nextDate(new Date())?.toDate() ?? undefined;
      } catch {
        // invalid schedule — leave nextRun undefined
      }
      result.set(jobName, { schedule, nextRun });
    }
    return result;
  }

  async trigger(jobName: string): Promise<void> {
    const fn = this.jobs.get(jobName);
    if (!fn) {
      if (this.isKnownJobName(jobName)) {
        throw new Error(
          `Job not registered: ${jobName} (its dependency was unavailable at startup)`,
        );
      }
      throw new Error(`Unknown job name: ${jobName}`);
    }
    await fn();
  }

  private isKnownJobName(jobName: string): boolean {
    return [
      'notification-purge',
      'soroban-event-indexer',
      'batch-small-confirmed-payments',
      'uptime-heartbeat',
      'queue-metrics-check',
    ].includes(jobName);
  }
}
