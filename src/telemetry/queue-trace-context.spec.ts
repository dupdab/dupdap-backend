import { context, propagation, trace } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { AsyncHooksContextManager } from '@opentelemetry/context-async-hooks';
import { runWithJobTraceContext, withTraceContext } from './queue-trace-context';

describe('queue trace context propagation', () => {
  const exporter = new InMemorySpanExporter();
  let provider: BasicTracerProvider;

  beforeAll(() => {
    context.setGlobalContextManager(new AsyncHooksContextManager().enable());
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
    provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
    trace.setGlobalTracerProvider(provider);
  });

  afterAll(async () => {
    await provider.shutdown();
    trace.disable();
    propagation.disable();
    context.disable();
  });

  it('leaves data untouched when no span is active', () => {
    const data = { a: 1 };
    expect(withTraceContext(data)).toBe(data);
  });

  it('worker span shares the traceId of the enqueueing request span', async () => {
    const tracer = trace.getTracer('test');
    let job: { data: { x: number; traceContext?: Record<string, string> } } = { data: { x: 1 } };
    let requestTraceId = '';

    tracer.startActiveSpan('request', (span) => {
      requestTraceId = span.spanContext().traceId;
      job = { data: withTraceContext(job.data) };
      span.end();
    });
    expect(job.data.traceContext?.traceparent).toContain(requestTraceId);

    exporter.reset();
    await runWithJobTraceContext(job, 'worker', async () => undefined);

    const worker = exporter.getFinishedSpans().find((s) => s.name === 'worker');
    expect(worker?.spanContext().traceId).toBe(requestTraceId);
  });
});
