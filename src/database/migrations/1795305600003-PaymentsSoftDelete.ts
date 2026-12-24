import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #1210: payments are soft-deleted (TypeORM @DeleteDateColumn "deletedAt") so
 * settlements and audit logs keep a valid target. Ensures the column exists
 * and indexes it, since every query now filters on "deletedAt" IS NULL.
 */
export class PaymentsSoftDelete1795305600003 implements MigrationInterface {
  name = 'PaymentsSoftDelete1795305600003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP NULL`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_payments_deleted_at" ON "payments" ("deletedAt") WHERE "deletedAt" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_payments_deleted_at"`);
    // "deletedAt" predates this migration (CreateCoreDomainTables) and is kept.
  }
}
