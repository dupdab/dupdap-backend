import type { Registry } from 'prom-client';
import { collectDefaultMetrics } from 'prom-client';

/**
 * Default prom-client metric families that are dropped from the registry
 * because no dashboard or alert uses them and they add series cardinality
 * (per-heap-space labels) or are deprecated. See docs/metrics.md.
 */
export const DISABLED_DEFAULT_METRICS: readonly string[] = [
  'nodejs_heap_space_size_total_bytes',
  'nodejs_heap_space_size_used_bytes',
  'nodejs_heap_space_size_available_bytes',
  'nodejs_active_handles',
  'nodejs_active_requests',
];

/**
 * Registers the Node.js default metrics (process_*, nodejs_*) on `registry`
 * and removes the families listed in {@link DISABLED_DEFAULT_METRICS}.
 * prom-client does not emit Go-style (`go_*`) metrics; only Node.js runtime
 * and process metrics are exposed.
 */
export function registerNodeDefaultMetrics(registry: Registry): void {
  collectDefaultMetrics({ register: registry });
  for (const name of DISABLED_DEFAULT_METRICS) {
    registry.removeSingleMetric(name);
  }
}
