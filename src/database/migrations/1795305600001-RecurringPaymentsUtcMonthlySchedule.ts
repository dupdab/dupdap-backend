import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * #1207: store recurring schedule times as timestamptz (UTC) and allow
 * calendar-month schedules anchored to a day of the month.
 */
export class RecurringPaymentsUtcMonthlySchedule1795305600001 implements MigrationInterface {
  name = 'RecurringPaymentsUtcMonthlySchedule1795305600001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Existing naive timestamps were written as UTC; keep the same instants.
    await queryRunner.query(
      `ALTER TABLE "recurring_payments" ALTER COLUMN "nextChargeAt" TYPE TIMESTAMPTZ USING "nextChargeAt" AT TIME ZONE 'UTC'`,
    );
    await queryRunner.query(
      `ALTER TABLE "recurring_payments" ALTER COLUMN "notifiedForChargeAt" TYPE TIMESTAMPTZ USING "notifiedForChargeAt" AT TIME ZONE 'UTC'`,
    );
    await queryRunner.query(`ALTER TABLE "recurring_payments" ALTER COLUMN "intervalDays" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "recurring_payments" ADD COLUMN IF NOT EXISTS "intervalMonths" integer`);
    await queryRunner.query(`ALTER TABLE "recurring_payments" ADD COLUMN IF NOT EXISTS "anchorDay" integer`);
    await queryRunner.query(
      `ALTER TABLE "recurring_payments" ADD CONSTRAINT "CHK_recurring_payments_interval" CHECK (("intervalDays" IS NOT NULL) <> ("intervalMonths" IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "recurring_payments" ADD CONSTRAINT "CHK_recurring_payments_anchor_day" CHECK ("anchorDay" IS NULL OR "anchorDay" BETWEEN 1 AND 31)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "recurring_payments" DROP CONSTRAINT IF EXISTS "CHK_recurring_payments_anchor_day"`);
    await queryRunner.query(`ALTER TABLE "recurring_payments" DROP CONSTRAINT IF EXISTS "CHK_recurring_payments_interval"`);
    // Keep month-based subscriptions on rollback by approximating them as 30-day intervals.
    await queryRunner.query(
      `UPDATE "recurring_payments" SET "intervalDays" = "intervalMonths" * 30 WHERE "intervalDays" IS NULL`,
    );
    await queryRunner.query(`ALTER TABLE "recurring_payments" DROP COLUMN IF EXISTS "anchorDay"`);
    await queryRunner.query(`ALTER TABLE "recurring_payments" DROP COLUMN IF EXISTS "intervalMonths"`);
    await queryRunner.query(`ALTER TABLE "recurring_payments" ALTER COLUMN "intervalDays" SET NOT NULL`);
    await queryRunner.query(
      `ALTER TABLE "recurring_payments" ALTER COLUMN "notifiedForChargeAt" TYPE TIMESTAMP USING "notifiedForChargeAt" AT TIME ZONE 'UTC'`,
    );
    await queryRunner.query(
      `ALTER TABLE "recurring_payments" ALTER COLUMN "nextChargeAt" TYPE TIMESTAMP USING "nextChargeAt" AT TIME ZONE 'UTC'`,
    );
  }
}
