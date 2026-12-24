import { Logger } from '@nestjs/common';
import { Counter, Histogram } from 'prom-client';
import { QueryRunner } from 'typeorm';
import { AdvancedConsoleLogger } from 'typeorm/logger/AdvancedConsoleLogger';

/** Prometheus counter of queries slower than DB_SLOW_QUERY_THRESHOLD_MS, by table. */
export const dbSlowQueryTotal = new Counter({
  name: 'db_slow_query_total',
  help: 'Total number of DB queries exceeding the slow query threshold',
  labelNames: ['table'],
});

/** Prometheus histogram of slow query durations, in seconds, by table (#1255). */
export const dbQueryDurationSeconds = new Histogram({
  name: 'db_query_duration_seconds',
  help: 'Database query duration in seconds',
  labelNames: ['table'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

/** Slow query threshold in ms. Read from DB_SLOW_QUERY_THRESHOLD_MS, default 1000 (#1255). */
export function slowQueryThresholdMs(): number {
  const raw = Number(process.env.DB_SLOW_QUERY_THRESHOLD_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 1000;
}

function tableFromQuery(query: string): string {
  const match = /(?:from|into|update|table)\s+"?([a-z_][a-z0-9_]*)"?/i.exec(query);
  return match?.[1] ?? 'unknown';
}

/**
 * Development query profiler (#533). TypeORM calls logQuerySlow() for any
 * query exceeding `maxQueryExecutionTime` (DB_SLOW_QUERY_THRESHOLD_MS,
 * default 1000ms). Logs the full query + params as WARN, bumps
 * db_slow_query_total{table}, and observes db_query_duration_seconds{table}.
 */
export class SlowQueryLogger extends AdvancedConsoleLogger {
  private readonly logger = new Logger('SlowQuery');

  constructor(private readonly thresholdMs = slowQueryThresholdMs()) {
    super();
  }

  logQuerySlow(
    time: number,
    query: string,
    parameters?: unknown[],
    _queryRunner?: QueryRunner,
  ): void {
    const table = tableFromQuery(query);
    dbSlowQueryTotal.inc({ table });
    dbQueryDurationSeconds.observe({ table }, time / 1000);
    this.logger.warn(
      `Slow query detected (${time}ms > ${this.thresholdMs}ms) [table=${table}]: ${query} -- parameters: ${JSON.stringify(parameters ?? [])}`,
    );
  }
}
