import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAmlFlagAssignment1795392000000 implements MigrationInterface {
  name = 'AddAmlFlagAssignment1795392000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "aml_flags" ADD COLUMN IF NOT EXISTS "assignedTo" character varying`);
    await queryRunner.query(`ALTER TABLE "aml_flags" ADD COLUMN IF NOT EXISTS "escalatedAt" TIMESTAMP`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "aml_flags" DROP COLUMN IF EXISTS "escalatedAt"`);
    await queryRunner.query(`ALTER TABLE "aml_flags" DROP COLUMN IF EXISTS "assignedTo"`);
  }
}
