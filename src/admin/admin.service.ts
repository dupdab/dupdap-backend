import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Payment } from '../payments/payment.entity';
import { BackupService } from '../backup/backup.service';
import { AdminAlertService } from './admin-alert.service';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    private readonly backupService: BackupService,
    private readonly adminAlertService: AdminAlertService,
  ) {}

  /**
   * Restores a backup and verifies the restored data integrity by comparing
   * the post-restore payments row count against the pre-backup snapshot count.
   *
   * See RECOVERY_DRILL.md for the documented verification procedure.
   */
  async restoreBackupAndVerify(backupId: string): Promise<{ verified: boolean; expected: number; actual: number }> {
    const snapshot = await this.backupService.getSnapshotCount(backupId);
    const expected = snapshot?.paymentsCount ?? 0;

    await this.backupService.restore(backupId);

    const actual = await this.countPayments();
    const verified = actual === expected;

    if (!verified) {
      this.logger.error(
        `Restore verification mismatch for backup ${backupId}: expected ${expected} payments, found ${actual}`,
      );
      await this.adminAlertService.sendAlert({
        severity: 'critical',
        title: 'Backup restore verification failed',
        message: `Restored backup ${backupId} has ${actual} payments, but the pre-backup snapshot recorded ${expected}. Data may be corrupted or incomplete.`,
        metadata: { backupId, expected, actual },
      });
    } else {
      this.logger.log(`Restore verification passed for backup ${backupId}: ${actual} payments`);
    }

    return { verified, expected, actual };
  }

  private async countPayments(): Promise<number> {
    return this.paymentRepository.count();
  }
}
