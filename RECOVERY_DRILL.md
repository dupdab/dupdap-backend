# Recovery Drill

This document describes the procedure for verifying that a restored backup is intact.

## Restore Verification Procedure

After a backup has been restored, the restore is **not** considered successful until the following verification steps pass.

### 1. Capture the pre-backup snapshot count

Before taking a backup (or from the backup metadata recorded at backup time), record the expected number of payment rows:

```sql
SELECT COUNT(*) FROM payments;
```

Store this value as the `pre_backup_payments_count` snapshot.

### 2. Restore the backup

Run the standard restore procedure for the target environment.

### 3. Verify restored integrity

After the restore completes, run the same count query against the restored database:

```sql
SELECT COUNT(*) FROM payments;
```

Compare the restored count to the `pre_backup_payments_count` snapshot.

- **Match** — the restore is verified intact; mark the drill as successful.
- **Mismatch** — the restore is considered corrupted/incomplete. Do **not** mark the restore as successful.

### 4. Admin alert on mismatch

The backup service automatically compares the restored `payments` count against the pre-backup snapshot and raises an admin alert when the counts do not match. On mismatch:

1. Confirm the alert was received by the admin/on-call channel.
2. Investigate the restore (check restore logs, disk space, and backup artifact integrity).
3. Re-run the restore from a known-good backup and repeat this verification procedure.

### 5. Record the drill

Log the drill date, the snapshot count, the restored count, and the verification outcome (pass/fail) in the recovery drill log.
