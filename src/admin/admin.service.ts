import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Payment } from '../payments/entities/payment.entity';
import { BackupService } from '../backup/backup.service';
import { AdminAlertService } from '../alerts/admin-alert.service';
import { Merchant } from '../merchants/entities/merchant.entity';
import {
  ADMIN_MERCHANT_SELECT,
  AdminMerchantResponseDto,
  toAdminMerchantResponseDto,
} from './dto/admin-merchant-response.dto';

interface RuntimeConfigSchemaEntry {
  type: 'string' | 'number' | 'boolean';
  default: string | number | boolean;
}

const RUNTIME_CONFIG_SCHEMA: Record<string, RuntimeConfigSchemaEntry> = {
  'app.maintenanceMode': { type: 'boolean', default: false },
  'app.maxUploadSizeMb': { type: 'number', default: 10 },
  'app.supportEmail': { type: 'string', default: 'support@example.com' },
  'payments.retryAttempts': { type: 'number', default: 3 },
  'payments.timeoutMs': { type: 'number', default: 30000 },
  'backup.retentionDays': { type: 'number', default: 30 },
};

const DEFAULT_RUNTIME_CONFIG_LIMIT = 50;

@Injectable()
export class AdminService implements OnModuleInit {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    private readonly backupService: BackupService,
    private readonly adminAlertService: AdminAlertService,
    @InjectRepository(Merchant)
    private readonly merchantRepository: Repository<Merchant>,
  ) {}

  /**
   * Validates all known runtime config keys at startup so corrupt DB values
   * are caught early instead of crashing the app at first use.
   */
  onModuleInit(): void {
    const result = this.validateRuntimeConfig();
    if (!result.valid) {
      this.logger.warn(
        `Runtime config validation failed at startup for keys: ${result.invalidKeys.join(', ')}. Falling back to defaults.`,
      );
    }
  }

  /**
   * Validates all known runtime config keys against the schema and returns
   * the validation result. Invalid values are reported with their expected type.
   */
  validateRuntimeConfig(): {
    valid: boolean;
    invalidKeys: string[];
    values: Record<string, string | number | boolean>;
  } {
    const invalidKeys: string[] = [];
    const values: Record<string, string | number | boolean> = {};

    for (const [key, schema] of Object.entries(RUNTIME_CONFIG_SCHEMA)) {
      const raw = process.env[key];
      if (raw === undefined || raw === '') {
        values[key] = schema.default;
        continue;
      }

      const parsed = this.parseRuntimeConfigValue(raw, schema.type);
      if (parsed === undefined) {
        invalidKeys.push(key);
        values[key] = schema.default;
      } else {
        values[key] = parsed;
      }
    }

    return { valid: invalidKeys.length === 0, invalidKeys, values };
  }

  /**
   * Returns a paginated view of runtime config keys, optionally filtered by
   * key prefix. Includes the total count of matching keys.
   */
  getRuntimeConfig(options: {
    page?: number;
    limit?: number;
    prefix?: string;
  } = {}): {
    items: Array<{ key: string; value: string | number | boolean }>;
    total: number;
    page: number;
    limit: number;
  } {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const limit = Math.max(
      1,
      Math.floor(options.limit ?? DEFAULT_RUNTIME_CONFIG_LIMIT),
    );
    const prefix = options.prefix;

    const allEntries = Object.entries(RUNTIME_CONFIG_SCHEMA)
      .filter(([key]) => (prefix ? key.startsWith(prefix) : true))
      .map(([key, schema]) => {
        const raw = process.env[key];
        const parsed =
          raw === undefined || raw === ''
            ? schema.default
            : this.parseRuntimeConfigValue(raw, schema.type) ?? schema.default;
        return { key, value: parsed };
      });

    const total = allEntries.length;
    const start = (page - 1) * limit;
    const items = allEntries.slice(start, start + limit);

    return { items, total, page, limit };
  }

  private parseRuntimeConfigValue(
    raw: string,
    type: RuntimeConfigSchemaEntry['type'],
  ): string | number | boolean | undefined {
    switch (type) {
      case 'boolean':
        if (raw === 'true') return true;
        if (raw === 'false') return false;
        return undefined;
      case 'number': {
        const num = Number(raw);
        return Number.isFinite(num) ? num : undefined;
      }
      case 'string':
        return raw;
      default:
        return undefined;
    }
  }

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

  /**
   * Paginated admin merchant list (#1253). Only the columns allow-listed in
   * AdminMerchantResponseDto are selected and returned; internal fields such
   * as suspendedReason, bank details and API key material never leave this
   * method.
   */
  async findAllMerchants(
    page = 1,
    limit = 20,
  ): Promise<{
    items: AdminMerchantResponseDto[];
    total: number;
    page: number;
    limit: number;
  }> {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const [merchants, total] = await this.merchantRepository.findAndCount({
      select: ADMIN_MERCHANT_SELECT,
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    return {
      items: merchants.map((merchant) => toAdminMerchantResponseDto(merchant)),
      total,
      page: safePage,
      limit: safeLimit,
    };
  }

  /** Single merchant detail mapped onto the same admin allow-list (#1253). */
  async findOneMerchant(id: string): Promise<AdminMerchantResponseDto | null> {
    const merchant = await this.merchantRepository.findOne({
      where: { id },
      select: ADMIN_MERCHANT_SELECT,
    });
    return merchant ? toAdminMerchantResponseDto(merchant) : null;
  }
}
