import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';

/** W3C trace context carrier serialised into Bull job data (`data.traceContext`). */
export type JobTraceContext = Record<string, string>;

/**
 * Returns a copy of `data` with the active W3C `traceparent` (and `tracestate`)
 * serialised into `data.traceContext`. When no span is active the data is
 * returned unchanged so jobs never carry an empty carrier.
 */
export function withTraceContext<T extends object>(
  data: T,
): T & { traceContext?: JobTraceContext } {
  const carrier: JobTraceContext = {};
  propagation.inject(context.active(), carrier);
  if (!carrier.traceparent) {
    return data;
  }
  return { ...data, traceContext: carrier };
}

/**
 * Restores the trace context stored in `job.data.traceContext` via
 * `propagation.extract()` and runs `fn` inside a consumer span that is a child
 * of the enqueueing request's span, so both share one traceId.
 */
export async function runWithJobTraceContext<T>(
  job: { data?: { traceContext?: JobTraceContext } | null },
  spanName: string,
  fn: () => Promise<T>,
): Promise<T> {
  const carrier = job.data?.traceContext ?? {};
  const parent = propagation.extract(context.active(), carrier);
  const tracer = trace.getTracer('dupdub-backend');

  return context.with(parent, () =>
    tracer.startActiveSpan(spanName, { kind: SpanKind.CONSUMER }, async (span) => {
      try {
        return await fn();
      } catch (error) {
        span.recordException(error instanceof Error ? error : new Error(String(error)));
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      } finally {
        span.end();
      }
    }),
  );
}
