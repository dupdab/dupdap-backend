jest.mock('../../src/backup/backup.service', () => ({ BackupService: class BackupService {} }));
jest.mock('../../src/alerts/admin-alert.service', () => ({
  AdminAlertService: class AdminAlertService {},
}));
jest.mock('../../src/payments/entities/payment.entity', () => ({
  Payment: class Payment {},
  PaymentStatus: {
    PENDING: 'pending',
    SETTLING: 'settling',
    COMPLETED: 'completed',
    EXPIRED: 'expired',
    FAILED: 'failed',
  },
}));

import { AdminService } from '../../src/admin/admin.service';
import { ADMIN_MERCHANT_RESPONSE_FIELDS } from '../../src/admin/dto/admin-merchant-response.dto';
import {
  KycStatus,
  Merchant,
  MerchantRole,
  MerchantStatus,
  SettlementFrequency,
} from '../../src/merchants/entities/merchant.entity';

/**
 * Admin merchant list serialization (#1253).
 * The endpoint must expose only the columns allow-listed in
 * AdminMerchantResponseDto. Internal entity fields such as
 * suspendedReason, internalNotes, passwordHash and API key material
 * must never appear in the response payload.
 */
describe('Admin merchant list serialization', () => {
  const buildMerchant = (): Merchant => {
    const merchant = new Merchant();
    merchant.id = 'merchant-1';
    merchant.email = 'merchant@example.com';
    merchant.passwordHash = '$2b$10$secret';
    merchant.businessName = 'Example Ltd';
    merchant.businessType = 'retail';
    merchant.country = 'NG';
    merchant.status = MerchantStatus.SUSPENDED;
    merchant.kycStatus = KycStatus.VERIFIED;
    merchant.suspended = true;
    merchant.suspendedReason = 'fraud investigation';
    (merchant as unknown as Record<string, unknown>).internalNotes = 'do not disclose';
    merchant.role = MerchantRole.MERCHANT;
    merchant.apiKey = 'raw-api-key';
    merchant.apiKeyHash = 'hashed-api-key';
    merchant.apiKeyLastFour = '1234';
    merchant.totpSecret = 'totp-secret';
    merchant.allowedIps = '10.0.0.1';
    merchant.sandboxMode = false;
    merchant.emailVerified = true;
    merchant.totalVolumeUsd = '1500.5';
    merchant.feeRate = '0.015';
    merchant.customFeeRate = null;
    merchant.settlementFrequency = SettlementFrequency.INSTANT;
    merchant.createdAt = new Date('2025-01-01T00:00:00Z');
    merchant.updatedAt = new Date('2025-01-02T00:00:00Z');
    return merchant;
  };

  const buildService = (findAndCount: jest.Mock, findOne: jest.Mock) =>
    new AdminService(
      { count: jest.fn() } as never,
      {} as never,
      { sendAlert: jest.fn() } as never,
      { findAndCount, findOne } as never,
    );

  it('list response contains only AdminMerchantResponseDto fields', async () => {
    const findAndCount = jest.fn().mockResolvedValue([[buildMerchant()], 1]);
    const service = buildService(findAndCount, jest.fn());

    const result = await service.findAllMerchants(1, 20);

    expect(findAndCount).toHaveBeenCalled();
    expect(result.total).toBe(1);
    const serialized = JSON.parse(JSON.stringify(result.items[0]));
    expect(Object.keys(serialized).sort()).toEqual([...ADMIN_MERCHANT_RESPONSE_FIELDS].sort());
    expect(serialized.suspendedReason).toBeUndefined();
    expect(serialized.internalNotes).toBeUndefined();
    expect(serialized.passwordHash).toBeUndefined();
    expect(serialized.apiKeyHash).toBeUndefined();
    expect(serialized.totpSecret).toBeUndefined();
  });

  it('single merchant detail response also omits internal fields', async () => {
    const findOne = jest.fn().mockResolvedValue(buildMerchant());
    const service = buildService(jest.fn(), findOne);

    const serialized = JSON.parse(JSON.stringify(await service.findOneMerchant('merchant-1')));

    expect(serialized.id).toBe('merchant-1');
    expect(Object.keys(serialized).sort()).toEqual([...ADMIN_MERCHANT_RESPONSE_FIELDS].sort());
    expect(serialized.suspendedReason).toBeUndefined();
    expect(serialized.internalNotes).toBeUndefined();
  });
});
