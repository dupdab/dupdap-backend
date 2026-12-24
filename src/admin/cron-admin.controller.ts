import { ApiOperation as AdminOperation, ApiResponse as AdminResponse, ApiBearerAuth as AdminBearer } from '@nestjs/swagger';
import { ApiErrors } from '../common/api-errors.decorator';
import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
  BadRequestException,
  InternalServerErrorException,
  HttpException,
  HttpStatus,
  Logger,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdminGuard } from '../auth/guards/admin.guard';
import { CronJobLog, CronJobStatus } from '../cron/entities/cron-job-log.entity';
import { CronJobRegistry } from '../cron/cron-job.registry';
import { SorobanEventIndexer } from '../stellar/soroban-event-indexer.service';
import { ReplaySorobanEventsDto } from './dto/replay-soroban-events.dto';

interface JobStatusDto {
  jobName: string;
  schedule?: string;
  nextRun?: Date;
  lastRun?: {
    status: CronJobStatus;
    completedAt?: Date;
    durationMs?: number;
    errorMessage?: string;
    itemsProcessed?: number;
  };
}

interface JobHistoryDto {
  id: string;
  jobName: string;
  status: CronJobStatus;
  startedAt: Date;
  completedAt?: Date;
  durationMs: number;
  errorMessage?: string;
  itemsProcessed?: number;
}

interface PaginatedHistoryDto {
  items: JobHistoryDto[];
  total: number;
  page: number;
  limit: number;
}

@ApiTags('admin.crons')
@UseGuards(AdminGuard)
@ApiErrors()
@AdminBearer('bearer')
@Controller({ path: 'admin/crons', version: '1' })
const MANUAL_TRIGGER_WINDOW_MS = 60_000;

export class CronAdminController {
  private readonly logger = new Logger(CronAdminController.name);
  private readonly manualTriggerWindows = new Map<string, number>();

  constructor(
    @InjectRepository(CronJobLog)
    private logRepo: Repository<CronJobLog>,
    private jobRegistry: CronJobRegistry,
    private sorobanIndexer: SorobanEventIndexer,
  ) {}

  @AdminResponse({ status: 200, description: 'Successful response' })
  @Get()
  @ApiOperation({ summary: 'List cron jobs status' })
  async listJobs(): Promise<JobStatusDto[]> {
    const registered = this.jobRegistry.getRegisteredJobs();
    const schedules = this.jobRegistry.getJobSchedules();
    const statuses: JobStatusDto[] = [];

    for (const jobName of registered) {
      const lastRun = await this.logRepo.findOne({
        where: { jobName },
        order: { startedAt: 'DESC' },
      });

      const scheduleInfo = schedules.get(jobName);

      statuses.push({
        jobName,
        schedule: scheduleInfo?.schedule,
        nextRun: scheduleInfo?.nextRun,
        lastRun: lastRun ? {
          status: lastRun.status,
          completedAt: lastRun.completedAt,
          durationMs: lastRun.durationMs,
          errorMessage: lastRun.errorMessage,
          itemsProcessed: lastRun.itemsProcessed,
        } : undefined,
      });
    }

    return statuses;
  }

  @AdminResponse({ status: 200, description: 'Successful response' })
  @Get(':jobName/history')
  @ApiOperation({ summary: 'Job history' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getHistory(
    @Param('jobName') jobName: string,
    @Query('page') page = '1',
    @Query('limit') limit = '50',
  ): Promise<PaginatedHistoryDto> {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [items, total] = await this.logRepo.findAndCount({
      where: { jobName },
      order: { startedAt: 'DESC' },
      skip,
      take: limitNum,
    });

    return {
      items: items.map(log => ({
        id: log.id,
        jobName: log.jobName,
        status: log.status,
        startedAt: log.startedAt,
        completedAt: log.completedAt,
        durationMs: log.durationMs,
        errorMessage: log.errorMessage,
        itemsProcessed: log.itemsProcessed,
      })),
      total,
      page: pageNum,
      limit: limitNum,
    };
  }

  @AdminResponse({ status: 201, description: 'Successful response' })
  @Post('soroban-event-indexer/replay')
  @ApiOperation({ summary: 'Replay Soroban contract events from a ledger (rewinds the indexer cursor)' })
  async replaySorobanEvents(@Body() dto: ReplaySorobanEventsDto) {
    await this.sorobanIndexer.replayFrom(dto.fromLedger);
    return { replayed: true, fromLedger: dto.fromLedger };
  }

  @AdminResponse({ status: 201, description: 'Successful response' })
  @AdminResponse({ status: 429, description: 'Manual trigger rate limit exceeded' })
  @Post(':jobName/trigger')
  @ApiOperation({
    summary: 'Manual trigger',
    description:
      'Rate limited to one manual trigger per job per minute. Returns 429 with ' +
      'Retry-After when the limit is exceeded.',
  })
  async triggerJob(
    @Param('jobName') jobName: string,
    @Req() req: Request & { user?: { id?: string; merchantId?: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    const registered = this.jobRegistry.getRegisteredJobs();
    if (!registered.includes(jobName)) {
      throw new BadRequestException(`Unknown job: ${jobName}`);
    }

    const now = Date.now();
    const lastTriggeredAt = this.manualTriggerWindows.get(jobName);
    if (lastTriggeredAt !== undefined && now - lastTriggeredAt < MANUAL_TRIGGER_WINDOW_MS) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((lastTriggeredAt + MANUAL_TRIGGER_WINDOW_MS - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Manual trigger for job ${jobName} is limited to once per minute`,
          retryAfter: retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.manualTriggerWindows.set(jobName, now);

    const actorId = req.user?.id ?? req.user?.merchantId ?? 'unknown';
    this.logger.log(
      `Manual cron trigger: job=${jobName} actor=${actorId} timestamp=${new Date(now).toISOString()}`,
    );

    try {
      await this.jobRegistry.trigger(jobName);
      return { triggered: true, jobName };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('not found')) {
        throw new BadRequestException(message);
      }
      throw new InternalServerErrorException(`Failed to trigger job: ${message}`);
    }
  }
}
