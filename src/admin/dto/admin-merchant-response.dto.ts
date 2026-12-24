import {
  KycStatus,
  Merchant,
  MerchantRole,
  MerchantStatus,
  SettlementFrequency,
} from '../../merchants/entities/merchant.entity';

/**
 * Explicit allow-list of merchant columns exposed to admins (#1253).
 * Anything not listed here (suspendedReason, internalNotes, secrets,
 * bank details, API key material) must never leave the service layer.
 */
export class AdminMerchantResponseDto {
  id: string;
  email: string;
  businessName: string;
  businessType: string | null;
  country: string | null;
  settlementCurrency: string;
  status: MerchantStatus;
  kycStatus: KycStatus;
  suspended: boolean;
  role: MerchantRole;
  sandboxMode: boolean;
  emailVerified: boolean;
  totalVolumeUsd: string;
  feeRate: string;
  customFeeRate: string | null;
  settlementFrequency: SettlementFrequency;
  createdAt: Date;
  updatedAt: Date;
}

/** DB columns backing AdminMerchantResponseDto (used for TypeORM `select`). */
export const ADMIN_MERCHANT_SELECT: (keyof Merchant)[] = [
  'id',
  'email',
  'businessName',
  'businessType',
  'country',
  'status',
  'kycStatus',
  'suspended',
  'role',
  'sandboxMode',
  'emailVerified',
  'totalVolumeUsd',
  'feeRate',
  'customFeeRate',
  'settlementFrequency',
  'createdAt',
  'updatedAt',
];

/** Field names allowed in an admin merchant response payload. */
export const ADMIN_MERCHANT_RESPONSE_FIELDS = [
  'id',
  'email',
  'businessName',
  'businessType',
  'country',
  'settlementCurrency',
  'status',
  'kycStatus',
  'suspended',
  'role',
  'sandboxMode',
  'emailVerified',
  'totalVolumeUsd',
  'feeRate',
  'customFeeRate',
  'settlementFrequency',
  'createdAt',
  'updatedAt',
] as const satisfies (keyof AdminMerchantResponseDto)[];

/** Maps a merchant entity onto the admin-facing DTO, dropping every other column. */
export function toAdminMerchantResponseDto(merchant: Merchant): AdminMerchantResponseDto {
  const dto = new AdminMerchantResponseDto();
  dto.id = merchant.id;
  dto.email = merchant.email;
  dto.businessName = merchant.businessName;
  dto.businessType = merchant.businessType ?? null;
  dto.country = merchant.country ?? null;
  dto.settlementCurrency = merchant.settlementCurrency;
  dto.status = merchant.status;
  dto.kycStatus = merchant.kycStatus;
  dto.suspended = merchant.suspended;
  dto.role = merchant.role;
  dto.sandboxMode = merchant.sandboxMode;
  dto.emailVerified = merchant.emailVerified;
  dto.totalVolumeUsd = merchant.totalVolumeUsd;
  dto.feeRate = merchant.feeRate;
  dto.customFeeRate = merchant.customFeeRate ?? null;
  dto.settlementFrequency = merchant.settlementFrequency;
  dto.createdAt = merchant.createdAt;
  dto.updatedAt = merchant.updatedAt;
  return dto;
}
