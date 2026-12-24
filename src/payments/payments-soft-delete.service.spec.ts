import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { getMetadataArgsStorage } from 'typeorm';
import { PaymentsService } from './payments.service';
import { Payment } from './entities/payment.entity';
import { HardDeletePaymentDto } from './dto/hard-delete-payment.dto';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

const JUSTIFICATION = 'Duplicate test payment created by integration bug INC-123';

function makeService(row: Partial<Payment> | null) {
  const repo = {
    findOne: jest.fn(async () => row),
    softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const service = new PaymentsService(
    repo as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, repo };
}

describe('Payment soft delete (#1210)', () => {
  it('declares a TypeORM soft-delete column, so finds and query builders exclude deleted payments', () => {
    const column = getMetadataArgsStorage().columns.find(
      (c) => c.target === Payment && c.propertyName === 'deletedAt',
    );
    expect(column?.mode).toBe('deleteDate');
  });

  it('soft-deletes instead of removing the row', async () => {
    const { service, repo } = makeService({ id: 'p1' });
    await service.softDelete('p1');
    expect(repo.softDelete).toHaveBeenCalledWith('p1');
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('404s when soft-deleting an unknown payment', async () => {
    const { service } = makeService(null);
    await expect(service.softDelete('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('admin hard delete', () => {
    it('permanently deletes a soft-deleted, unsettled payment with a justification', async () => {
      const { service, repo } = makeService({ id: 'p1', deletedAt: new Date(), settlementId: null });
      await expect(service.hardDelete('p1', JUSTIFICATION)).resolves.toEqual({ id: 'p1', deleted: true });
      expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'p1' }, withDeleted: true });
      expect(repo.delete).toHaveBeenCalledWith('p1');
    });

    it('requires an explicit justification', async () => {
      const { service, repo } = makeService({ id: 'p1', deletedAt: new Date() });
      await expect(service.hardDelete('p1', 'oops')).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.delete).not.toHaveBeenCalled();

      const errors = await validate(plainToInstance(HardDeletePaymentDto, { justification: '   short   ' }));
      expect(errors).toHaveLength(1);
    });

    it('refuses payments that are not soft-deleted yet', async () => {
      const { service, repo } = makeService({ id: 'p1', deletedAt: null as any });
      await expect(service.hardDelete('p1', JUSTIFICATION)).rejects.toBeInstanceOf(ConflictException);
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it('refuses payments linked to a settlement, so no settlement foreign key breaks', async () => {
      const { service, repo } = makeService({ id: 'p1', deletedAt: new Date(), settlementId: 's1' });
      await expect(service.hardDelete('p1', JUSTIFICATION)).rejects.toThrow(/linked to settlement s1/);
      expect(repo.delete).not.toHaveBeenCalled();
    });
  });
});
