import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Settlements:
 * - #1214 nullable "completedAt" (set when a settlement completes);
 * - #1216 indexes on "completedAt" and ("merchantId", "completedAt") for reconciliation;
 * - #1217 "feeRateApplied", the fee rate used at settlement time. Existing rows get
 *   the current default platform rate (0.015).
 */
export class SettlementCompletedAtAndFeeRate1795305600002 implements MigrationInterface {
  name = 'SettlementCompletedAtAndFeeRate1795305600002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP NULL`);
    await queryRunner.query(
      `ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "feeRateApplied" numeric(10,6) NOT NULL DEFAULT 0.015`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_SETTLEMENT_COMPLETED_AT" ON "settlements" ("completedAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_SETTLEMENT_MERCHANT_COMPLETED_AT" ON "settlements" ("merchantId", "completedAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_SETTLEMENT_MERCHANT_COMPLETED_AT"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_SETTLEMENT_COMPLETED_AT"`);
    await queryRunner.query(`ALTER TABLE "settlements" DROP COLUMN IF EXISTS "feeRateApplied"`);
    // "completedAt" predates this migration (CreateCoreDomainTables) and is kept.
  }
}
