import { QueryRunner } from 'typeorm';
import { SetPaymentsAutovacuumScaleFactor1795305600001 } from './1795305600001-SetPaymentsAutovacuumScaleFactor';

describe('SetPaymentsAutovacuumScaleFactor1795305600001', () => {
  it('sets the payments autovacuum scale factor and reverts it to the default', async () => {
    const queryRunner = {
      hasTable: jest.fn().mockResolvedValue(true),
      query: jest.fn().mockResolvedValue(undefined),
    } as unknown as QueryRunner;
    const migration = new SetPaymentsAutovacuumScaleFactor1795305600001();

    await migration.up(queryRunner);
    expect(queryRunner.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('autovacuum_vacuum_scale_factor = 0.01'),
    );

    await migration.down(queryRunner);
    expect(queryRunner.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('RESET (autovacuum_vacuum_scale_factor)'),
    );
  });
});
