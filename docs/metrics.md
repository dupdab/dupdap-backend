# Metrics reference

`GET /metrics` exposes Prometheus metrics from `prom-client`. The application
emits Node.js runtime metrics only; there are no Go-style (`go_*`) metrics.
Default metrics are registered by `registerNodeDefaultMetrics`
(`src/metrics/default-metrics.config.ts`).

## Default metrics collected and Grafana panel mapping

| Metric family | Grafana panel |
|---------------|---------------|
| `process_cpu_user_seconds_total`, `process_cpu_system_seconds_total`, `process_cpu_seconds_total` | Process CPU (`rate(process_cpu_seconds_total[5m])`) |
| `process_resident_memory_bytes`, `process_virtual_memory_bytes` | Process memory |
| `process_open_fds`, `process_max_fds` | File descriptors |
| `process_start_time_seconds` | Uptime / restarts |
| `nodejs_eventloop_lag_seconds` (+ `_min/_max/_mean/_stddev/_p50/_p90/_p99`) | Event loop lag |
| `nodejs_heap_size_total_bytes`, `nodejs_heap_size_used_bytes`, `nodejs_external_memory_bytes` | Heap usage |
| `nodejs_gc_duration_seconds` | GC pauses |
| `nodejs_version_info` | Runtime version annotation |

## Removed default families

The following families are removed from the registry to reduce cardinality:
`nodejs_heap_space_size_total_bytes`, `nodejs_heap_space_size_used_bytes`,
`nodejs_heap_space_size_available_bytes` (one series per V8 heap space),
`nodejs_active_handles`, `nodejs_active_requests` (deprecated). Edit
`DISABLED_DEFAULT_METRICS` to change this.

## Application metrics

`http_requests_total`, `http_request_duration_seconds`,
`db_pool_utilization_ratio`, `db_pool_connections{state}`.
