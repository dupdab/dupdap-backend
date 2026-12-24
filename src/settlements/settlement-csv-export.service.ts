import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { Settlement } from './entities/settlement.entity';
import { SettlementExport } from './entities/settlement-export.entity';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { MerchantsService } from '../merchants/merchants.service';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Masks a bank account / IBAN for exports, keeping only the last 4 digits
 * (e.g. "****1234"). Spaces and separators are ignored (#1211).
 */
export function maskAccountNumber(accountNumber: string | null | undefined): string {
  if (!accountNumber) return '';
  const compact = String(accountNumber).replace(/[\s-]/g, '');
  if (compact.length <= 4) return '****';
  return `****${compact.slice(-4)}`;
}

/** RFC 4180 cell with spreadsheet formula injection neutralised. */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const HEADER = [
  'settlementId',
  'createdAt',
  'completedAt',
  'status',
  'totalAmountUsd',
  'feeAmountUsd',
  'netAmountUsd',
  'fiatCurrency',
  'fiatAmount',
  'bankReference',
  'bankAccountNumber',
];

/**
 * Settlement CSV exports (#1211). The merchant export masks the bank account
 * number to its last 4 digits; the admin export shows the full number and
 * writes an audit log entry every time it is used.
 */
@Injectable()
export class SettlementCsvExportService {
  constructor(
    @InjectRepository(Settlement)
    private readonly settlements: Repository<Settlement>,
    @InjectRepository(SettlementExport)
    private readonly exports: Repository<SettlementExport>,
    @InjectRepository(AuditLog)
    private readonly auditLogs: Repository<AuditLog>,
    private readonly merchants: MerchantsService,
  ) {}

  /** Merchant-facing export: account numbers are always masked. */
  async merchantExport(merchantId: string, from?: string, to?: string): Promise<{ csv: string }> {
    return { csv: await this.build(merchantId, from, to, true) };
  }

  /** Admin export: full account numbers, recorded in the audit log. */
  async adminExport(
    merchantId: string,
    from: string | undefined,
    to: string | undefined,
    actor: string,
    ip?: string,
  ): Promise<{ csv: string }> {
    const csv = await this.build(merchantId, from, to, false);
    await this.auditLogs.save(
      this.auditLogs.create({
        actor,
        action: 'SETTLEMENT_EXPORT_FULL_ACCOUNT_NUMBER',
        resource: `merchant:${merchantId}`,
        before: null,
        after: { merchantId, from: from ?? null, to: to ?? null, unmaskedAccountNumber: true },
        ip: ip ?? null,
      } as Partial<AuditLog>),
    );
    return { csv };
  }

  /** Previously generated export file by download token. */
  async getByToken(token: string): Promise<SettlementExport> {
    const record = await this.exports.findOne({ where: { downloadToken: token } });
    if (!record || !record.fileData) throw new NotFoundException('Export not found');
    if (record.expiresAt && record.expiresAt.getTime() < Date.now()) {
      throw new GoneException('This export link has expired');
    }
    return record;
  }

  private async build(merchantId: string, from: string | undefined, to: string | undefined, mask: boolean) {
    for (const [name, value] of [['from', from], ['to', to]] as const) {
      if (value !== undefined && value !== '' && !DATE_RE.test(value)) {
        throw new BadRequestException(`${name} must be YYYY-MM-DD`);
      }
    }
    const start = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
    const end = to ? new Date(`${to}T23:59:59.999Z`) : undefined;
    const createdAt = start && end ? Between(start, end) : start ? MoreThanOrEqual(start) : end ? LessThanOrEqual(end) : undefined;

    const [rows, merchant] = await Promise.all([
      this.settlements.find({
        where: createdAt ? { merchantId, createdAt } : { merchantId },
        order: { createdAt: 'ASC' },
      }),
      this.merchants.findOne(merchantId),
    ]);
    const account = mask
      ? maskAccountNumber(merchant?.bankAccountNumber)
      : merchant?.bankAccountNumber ?? '';

    const lines = [HEADER.join(',')];
    for (const s of rows) {
      lines.push(
        [
          s.id,
          s.createdAt,
          s.completedAt,
          s.status,
          s.totalAmountUsd,
          s.feeAmountUsd,
          s.netAmountUsd,
          s.fiatCurrency,
          s.fiatAmount,
          s.bankReference,
          account,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return lines.join('\r\n');
  }
}
