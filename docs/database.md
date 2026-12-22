# Database

This document describes the database schema, materialized views, and refresh scheduling used by the analytics layer.

## Tables

- `payments` — raw payment records (one row per charge).
- `merchants` — merchant accounts.
- `refunds` — refund records linked to payments.

## Materialized views

### `daily_payment_volume`

Aggregates payment volume per merchant per day. Daily analytics queries read from this view instead of scanning `payments` directly.

```sql
CREATE MATERIALIZED VIEW daily_payment_volume AS
SELECT
    merchant_id,
    date_trunc('day', created_at) AS day,
    COUNT(*)                     AS payment_count,
    SUM(amount)                  AS total_amount
FROM payments
GROUP BY merchant_id, date_trunc('day', created_at);

CREATE UNIQUE INDEX daily_payment_volume_pkey
    ON daily_payment_volume (merchant_id, day);
```

### `monthly_payment_volume`

Aggregates payment volume per merchant per month. Monthly analytics queries read from this view instead of scanning `payments` directly, which is prohibitively slow for high-volume merchants.

```sql
CREATE MATERIALIZED VIEW monthly_payment_volume AS
SELECT
    merchant_id,
    date_trunc('month', created_at) AS month,
    COUNT(*)                        AS payment_count,
    SUM(amount)                     AS total_amount
FROM payments
GROUP BY merchant_id, date_trunc('month', created_at);

CREATE UNIQUE INDEX monthly_payment_volume_pkey
    ON monthly_payment_volume (merchant_id, month);
```

## Refresh scheduling

Both materialized views are refreshed daily. The refresh runs after the daily aggregation job and uses `REFRESH MATERIALIZED VIEW CONCURRENTLY` (enabled by the unique indexes above) so reads are not blocked during refresh.

```sql
REFRESH MATERIALIZED VIEW CONCURRENTLY daily_payment_volume;
REFRESH MATERIALIZED VIEW CONCURRENTLY monthly_payment_volume;
```

- Put equality columns first, then the range or sort column (for example `(merchantId, status, createdAt)`).
- Do not add an index whose leading columns are already covered by an existing one, such as a second `(merchantId)` index.
- Every index adds write cost to `payments`, which is updated on every status transition. Add an index only when a query in the code above needs it.

## Autovacuum for high-write tables

PostgreSQL autovacuum prevents dead tuples from accumulating and refreshes planner
statistics. For high-write tables, tune vacuum per table rather than lowering
the cluster-wide threshold. The `payments` table uses
`autovacuum_vacuum_scale_factor = 0.01`; vacuum can then start after dead tuples
reach approximately 1% of the table's estimated live rows (plus
`autovacuum_vacuum_threshold`).

### Monitor vacuum activity

Check dead-tuple estimates, vacuum recency, and activity for the payments table:

```sql
SELECT
    relname,
    n_live_tup,
    n_dead_tup,
    round(100.0 * n_dead_tup / NULLIF(n_live_tup + n_dead_tup, 0), 2)
        AS estimated_dead_tuple_percent,
    last_autovacuum,
    autovacuum_count
FROM pg_stat_user_tables
WHERE relname = 'payments';

SELECT
    pid,
    relid::regclass AS table_name,
    phase,
    heap_blks_scanned,
    heap_blks_total,
    heap_blks_vacuumed
FROM pg_stat_progress_vacuum
WHERE relid = 'payments'::regclass;
```

Investigate a rising `n_dead_tup`, a high estimated dead-tuple percentage, or an
old `last_autovacuum` during sustained write traffic. Confirm autovacuum is
enabled and inspect relevant server settings with:

```sql
SHOW autovacuum;
SHOW autovacuum_vacuum_threshold;
SHOW autovacuum_vacuum_scale_factor;
```

### Manual vacuum runbook

Use a manual vacuum when dead tuples remain high and automatic vacuuming has
not caught up:

1. Check `pg_stat_user_tables` and `pg_stat_progress_vacuum` above; confirm no
   vacuum is already running on `payments`.
2. Run `VACUUM (ANALYZE) payments;` using `psql` in autocommit mode.
   **`VACUUM` cannot run inside a transaction block.** Do not wrap this command
   in `BEGIN`/`COMMIT` or execute it from a migration transaction.
3. Recheck `n_dead_tup`, `last_vacuum`, and `last_autoanalyze` in
   `pg_stat_user_tables`, and watch application latency while it runs.

`VACUUM (ANALYZE)` does not take an exclusive table lock, but still consumes
I/O and CPU; schedule it during a lower-traffic period when possible. Do not
use `VACUUM FULL` as routine maintenance because it rewrites the table and
requires an exclusive lock.

---

## Point-in-time recovery (WAL archiving)

Daily base backups alone limit recovery to the last backup. To recover to an arbitrary point (for example, just before a bad migration), PostgreSQL must continuously archive its write-ahead log (WAL). The settings below enable WAL archiving and push segments to S3.

### Required `postgresql.conf` settings

```conf
# Enable WAL archiving for PITR.
wal_level = replica
archive_mode = on

# Push each completed WAL segment to S3. %p is the segment path, %f the filename.
archive_command = 'aws s3 cp %p s3://$WAL_BUCKET/wal/%f --only-show-errors'

# Force a segment switch so low-traffic periods still produce archived WAL.
archive_timeout = 60

# Used during recovery to fetch archived segments from S3.
restore_command = 'aws s3 cp s3://$WAL_BUCKET/wal/%f %p --only-show-errors'
```

Notes:

- `wal_level` must be `replica` or higher; `archive_mode` requires a restart to take effect.
- `archive_command` must exit `0` only when the segment is durably stored. `aws s3 cp` returns non-zero on failure, so PostgreSQL retries the segment.
- Set `WAL_BUCKET` (and AWS credentials/region) in the database host environment. Grant the instance role `s3:PutObject` on `s3://$WAL_BUCKET/wal/*` and `s3:GetObject` for restores.
- Keep `archive_timeout` low enough that the recovery point objective (RPO) is met; 60s bounds the unarchived window.
- Verify archiving with `SELECT * FROM pg_stat_archiver;` — `failed_count` should stay at `0` and `last_archived_time` should advance.

### Recovery drill procedure

Run this drill quarterly against a scratch instance to confirm WAL-based PITR works end to end.

1. **Confirm archiving is healthy.** On production, check `pg_stat_archiver`: `failed_count = 0` and `last_archived_time` is recent. List a few segments: `aws s3 ls s3://$WAL_BUCKET/wal/ | tail`.
2. **Restore the base backup.** Provision a scratch instance and restore the latest base backup into its data directory.
3. **Configure recovery.** In `postgresql.auto.conf` (or `recovery.conf` on older versions) set `restore_command` as above and a target time:
   ```conf
   restore_command = 'aws s3 cp s3://$WAL_BUCKET/wal/%f %p --only-show-errors'
   recovery_target_time = '2024-01-01 12:00:00+00'
   recovery_target_action = 'promote'
   ```
4. **Start and replay.** Start PostgreSQL; it replays archived WAL up to `recovery_target_time`, then promotes. Watch the log for `archive recovery complete`.
5. **Validate.** Run a known query (for example, a payment created just before the target time) and confirm the row exists while later changes do not. Record the achieved RPO (time between target and last archived segment).
6. **Record results.** Note the drill date, target time, achieved RPO, and any `pg_stat_archiver` failures in the ops runbook. Investigate any `failed_count > 0` before the next drill.

Schedule these statements in the same daily job that refreshes `daily_payment_volume`.
