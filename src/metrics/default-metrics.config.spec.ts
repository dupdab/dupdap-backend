import { Registry } from 'prom-client';
import { DISABLED_DEFAULT_METRICS, registerNodeDefaultMetrics } from './default-metrics.config';

describe('registerNodeDefaultMetrics', () => {
  it('keeps Node.js process metrics and drops disabled families', async () => {
    const registry = new Registry();
    registerNodeDefaultMetrics(registry);
    const names = (await registry.getMetricsAsJSON()).map((m) => m.name);

    expect(names).toContain('process_cpu_seconds_total');
    expect(names).toContain('nodejs_eventloop_lag_seconds');
    expect(names.some((n) => n.startsWith('go_'))).toBe(false);
    for (const disabled of DISABLED_DEFAULT_METRICS) {
      expect(names).not.toContain(disabled);
    }
  });
});
