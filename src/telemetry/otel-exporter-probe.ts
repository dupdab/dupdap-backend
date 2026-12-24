import { Logger } from '@nestjs/common';
import * as net from 'node:net';

export type OtelExporterState = 'disabled' | 'unknown' | 'reachable' | 'unreachable';

export interface OtelExporterStatus {
  state: OtelExporterState;
  endpoint: string | null;
  checkedAt: string | null;
  error?: string;
}

const logger = new Logger('Telemetry');
const PROBE_TIMEOUT_MS = 3000;

let status: OtelExporterStatus = { state: 'disabled', endpoint: null, checkedAt: null };

export function getOtelExporterStatus(): OtelExporterStatus {
  return status;
}

/** Records an exporter failure observed at runtime (e.g. from an export callback). */
export function recordOtelExporterFailure(error: unknown): void {
  status = {
    ...status,
    state: 'unreachable',
    checkedAt: new Date().toISOString(),
    error: error instanceof Error ? error.message : String(error),
  };
}

/**
 * Time-bounded TCP connect to the OTLP endpoint. Never throws; logs a WARN when
 * the endpoint cannot be reached so a silent exporter failure is visible at startup.
 */
export async function probeOtelExporter(
  endpoint: string | null,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<OtelExporterStatus> {
  if (!endpoint) {
    status = { state: 'disabled', endpoint: null, checkedAt: new Date().toISOString() };
    return status;
  }

  status = { state: 'unknown', endpoint, checkedAt: null };
  try {
    const url = new URL(endpoint);
    const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
    await new Promise<void>((resolve, reject) => {
      const socket = net.connect({ host: url.hostname, port });
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('timeout', () => {
        socket.destroy();
        reject(new Error(`connection timed out after ${timeoutMs}ms`));
      });
      socket.once('error', (err) => {
        socket.destroy();
        reject(err);
      });
    });
    status = { state: 'reachable', endpoint, checkedAt: new Date().toISOString() };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    status = { state: 'unreachable', endpoint, checkedAt: new Date().toISOString(), error: message };
    logger.warn(
      `OpenTelemetry is enabled but the OTLP exporter endpoint ${endpoint} is unreachable (${message}); traces will be dropped.`,
    );
  }
  return status;
}
