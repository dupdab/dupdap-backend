import { MigrationInterface, QueryRunner } from 'typeorm';

export class SetPaymentsAutovacuumScaleFactor1795305600001 implements MigrationInterface {
  name = 'SetPaymentsAutovacuumScaleFactor1795305600001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('payments'))) {
      return;
    }

    await queryRunner.query(`
      ALTER TABLE "payments"
      SET (autovacuum_vacuum_scale_factor = 0.01)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('payments'))) {
      return;
    }

    await queryRunner.query(`
      ALTER TABLE "payments"
      RESET (autovacuum_vacuum_scale_factor)
    `);
  }
}
