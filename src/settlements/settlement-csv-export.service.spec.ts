import { maskAccountNumber, SettlementCsvExportService } from './settlement-csv-export.service';

const SETTLEMENTS = [
  {
    id: 's1',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    completedAt: new Date('2026-12-02T10:00:00Z'),
    status: 'completed',
    totalAmountUsd: '100.000000',
    feeAmountUsd: '1.500000',
    netAmountUsd: '98.500000',
    fiatCurrency: 'NGN',
    fiatAmount: '150000.000000',
    bankReference: 'BR-1',
  },
];

function makeService() {
  const settlements = { find: jest.fn().mockResolvedValue(SETTLEMENTS) };
  const exports = { findOne: jest.fn() };
  const auditLogs = { create: jest.fn((v) => v), save: jest.fn(async (v) => v) };
  const merchants = { findOne: jest.fn().mockResolvedValue({ id: 'm1', bankAccountNumber: 'GB82 WEST 1234 5698 7654 32' }) };
  const service = new SettlementCsvExportService(settlements as any, exports as any, auditLogs as any, merchants as any);
  return { service, auditLogs, settlements };
}

describe('maskAccountNumber (#1211)', () => {
  it('keeps only the last 4 digits', () => {
    expect(maskAccountNumber('0123456789')).toBe('****6789');
    expect(maskAccountNumber('GB82 WEST 1234 5698 7654 32')).toBe('****5432');
    expect(maskAccountNumber('123')).toBe('****');
    expect(maskAccountNumber(null)).toBe('');
  });
});

describe('Settlement CSV exports (#1211)', () => {
  it('masks the bank account number in the merchant export', async () => {
    const { service } = makeService();

    const { csv } = await service.merchantExport('m1', '2026-12-01', '2026-12-31');

    const [header, row] = csv.split('\r\n');
    expect(header.split(',')).toContain('bankAccountNumber');
    expect(row.endsWith(',****5432')).toBe(true);
    expect(csv).not.toContain('WEST');
    expect(csv).not.toContain('1234 5698');
  });

  it('shows the full number in the admin export and records an audit log entry', async () => {
    const { service, auditLogs } = makeService();

    const { csv } = await service.adminExport('m1', undefined, undefined, 'admin-7', '10.0.0.9');

    expect(csv).toContain('GB82 WEST 1234 5698 7654 32');
    expect(auditLogs.save).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: 'admin-7',
        action: 'SETTLEMENT_EXPORT_FULL_ACCOUNT_NUMBER',
        resource: 'merchant:m1',
        ip: '10.0.0.9',
      }),
    );
  });

  it('rejects malformed date filters', async () => {
    const { service } = makeService();
    await expect(service.merchantExport('m1', '01/12/2026')).rejects.toThrow('from must be YYYY-MM-DD');
  });
});
