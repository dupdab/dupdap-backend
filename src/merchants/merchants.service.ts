import { Injectable, NotFoundException, BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import Big from 'big.js';
import { instanceToPlain } from 'class-transformer';
import { Merchant, MerchantStatus, SettlementFrequency, KycStatus } from './entities/merchant.entity';
import { ApiScope, API_KEY_SCOPES } from '../auth/scopes';
import { UpdateMerchantDto } from './dto/create-merchant.dto';
import { UpdateTransactionLimitsDto } from './dto/update-transaction-limits.dto';
import { CacheService } from '../cache/cache.service';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { isValidIpOrCidr } from '../security/ip-allowlist.guard';

/** Maximum allowed API key lifetime in milliseconds (365 days). */
const MAX_EXPIRY_MS = 365 * 24 * 60 * 60 * 1000;

/** E.164 phone format: +[country code][number], 7–15 digits total. */
const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;

@Injectable()
export class MerchantsService {
  private readonly activeMerchantCountCacheKey = 'merchant:active:count';
  private readonly activeMerchantCountTtlSeconds = 300;

  constructor(
    @InjectRepository(Merchant)
    private merchantsRepo: Repository<Merchant>,
    @InjectRepository(AuditLog)
    private readonly auditLogRepo: Repository<AuditLog>,
    private readonly cache: CacheService,
  ) {}

  async getActiveMerchantCount(): Promise<number> {
    const { value } = await this.cache.getOrSet<number>(
      this.activeMerchantCountCacheKey,
      () => this.merchantsRepo.count({ where: { status: MerchantStatus.ACTIVE } }),
      { ttlSeconds: this.activeMerchantCountTtlSeconds },
    );
    return value;
  }

  /** Top merchant IDs for cache warmup (ordered by creation, capped). */
  async getTopMerchantIds(limit = 50): Promise<string[]> {
    const merchants = await this.merchantsRepo.find({
      where: { status: MerchantStatus.ACTIVE },
      select: ['id'],
      order: { createdAt: 'ASC' },
      take: limit,
    });
    return merchants.map((m) => m.id);
  }

  async findOne(id: string): Promise<Merchant> {
    const merchant = await this.merchantsRepo.findOne({ where: { id } });
    if (!merchant) throw new NotFoundException('Merchant not found');
    return merchant;
  }

  async update(id: string, dto: UpdateMerchantDto): Promise<Merchant> {
    const merchant = await this.findOne(id);

    const before = this.toAuditSnapshot(merchant);

    // #1233: business name changes are auditable and gated. A name that
    // matches another verified merchant is queued for admin review instead of
    // being applied immediately (impersonation risk).
    const nameChangeRequested =
      dto.businessName !== undefined && dto.businessName !== merchant.businessName;
    if (nameChangeRequested) {
      const normalized = dto.businessName.trim().toLowerCase();
      const verifiedMatches = await this.merchantsRepo.find({
        where: { kycStatus: KycStatus.VERIFIED },
        select: ['id', 'businessName'],
      });
      const conflict = verifiedMatches.some(
        (m) => m.id !== id && (m.businessName ?? '').trim().toLowerCase() === normalized,
      );

      await this.auditLogRepo.save({
        actor: id,
        action: 'MERCHANT_BUSINESS_NAME_CHANGE_REQUESTED',
        resource: `merchant:${id}`,
        before: { businessName: merchant.businessName ?? null },
        after: {
          businessName: dto.businessName,
          requiresReview: conflict,
        },
      });

      if (conflict) {
        // Do not apply the name; leave it pending admin review.
        delete dto.businessName;
      }
    }

    if (dto.businessName !== undefined) merchant.businessName = dto.businessName;
    if (dto.businessType !== undefined) merchant.businessType = dto.businessType;
    if (dto.country !== undefined) merchant.country = dto.country;
    if (dto.bankAccountNumber !== undefined) merchant.bankAccountNumber = dto.bankAccountNumber;
    if (dto.bankCode !== undefined) merchant.bankCode = dto.bankCode;
    if (dto.bankName !== undefined) merchant.bankName = dto.bankName;

    const updated = await this.merchantsRepo.save(merchant);
    await this.cache.del(this.activeMerchantCountCacheKey);

    // Audit every merchant settings change (#543). Sensitive bank account
    // numbers are masked; never persisted in cleartext in the log.
    const after = this.toAuditSnapshot(updated);
    await this.auditLogRepo.save({
      actor: id,
      action: 'MERCHANT_SETTINGS_UPDATED',
      resource: `merchant:${id}`,
      before,
      after,
    });

    return updated;
  }

  /** Pending business-name change requests awaiting admin review (#1233). */
  async listPendingBusinessNameChanges() {
    const entries = await this.auditLogRepo.find({
      where: { action: 'MERCHANT_BUSINESS_NAME_CHANGE_REQUESTED' },
      order: { createdAt: 'DESC' },
      take: 200,
    });
    return entries
      .filter((e) => (e.after as Record<string, unknown> | null)?.requiresReview === true)
      .map((e) => ({
        auditLogId: e.id,
        merchantId: String(e.resource ?? '').replace(/^merchant:/, ''),
        requestedBusinessName: (e.after as Record<string, unknown>).businessName,
        previousBusinessName: (e.before as Record<string, unknown> | null)?.businessName ?? null,
        requestedAt: e.createdAt,
      }));
  }

  /** Auditable merchant settings snapshot with bank account masked. */
  private toAuditSnapshot(m: Merchant): Record<string, unknown> {
    return {
      businessName: m.businessName ?? null,
      businessType: m.businessType ?? null,
      country: m.country ?? null,
      bankAccountNumber: m.bankAccountNumber
        ? `****${String(m.bankAccountNumber).slice(-4)}`
        : null,
      bankCode: m.bankCode ?? null,
      bankName: m.bankName ?? null,
    };
  }

  /** Paginated audit log for the merchant's own settings changes (#543). */
  async getAuditLog(merchantId: string, page = 1, limit = 20) {
    const [items, total] = await this.auditLogRepo.findAndCount({
      where: { resource: `merchant:${merchantId}` },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const mapped = items.map((e) => ({
      actorId: (e as unknown as Record<string, unknown>).actor,
      action: (e as unknown as Record<string, unknown>).action,
      before: (e as unknown as Record<string, unknown>).before,
      after: (e as unknown as Record<string, unknown>).after,
      timestamp: (e as unknown as Record<string, unknown>).createdAt,
    }));
    return { items: mapped, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async generateApiKey(
    id: string,
    scopes?: ApiScope[],
    expiresAt?: Date,
  ): Promise<{ apiKey: string; expiresAt: Date | null }> {
    const invalidScopes = [
      ...new Set((scopes ?? []).filter((scope) => !API_KEY_SCOPES.includes(scope))),
    ];
    if (invalidScopes.length > 0) {
      throw new BadRequestException(`Invalid API key scopes: ${invalidScopes.join(', ')}`);
    }
    if (expiresAt != null) {
      const maxExpiry = new Date(Date.now() + MAX_EXPIRY_MS);
      if (expiresAt <= new Date()) {
        throw new BadRequestException('expiresAt must be in the future');
      }
      if (expiresAt > maxExpiry) {
        throw new BadRequestException('expiresAt must not be more than 1 year from now');
      }
    }

    const merchant = await this.findOne(id);
    const rawKey = `cpk_${crypto.randomBytes(32).toString('hex')}`;
    const hash = await bcrypt.hash(rawKey, 10);

    merchant.apiKey = rawKey.substring(0, 12) + '...';
    merchant.apiKeyHash = hash;
    merchant.apiKeyLookupHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    merchant.apiKeyScopes = scopes?.length ? scopes : API_KEY_SCOPES;
    merchant.apiKeyExpiresAt = expiresAt ?? null;
    // Reset the reminder flag whenever a new key is issued
    merchant.apiKeyExpirySentAt = null;
    await this.merchantsRepo.save(merchant);

    return { apiKey: rawKey, expiresAt: merchant.apiKeyExpiresAt };
  }

  /**
   * Replace the IP allowlist for the merchant's API key. An empty list removes
   * the restriction. Writes an audit log entry.
   */
  async setApiKeyIpAllowlist(id: string, cidrs: string[]): Promise<Merchant> {
    const invalid = cidrs.filter((entry) => !isValidIpOrCidr(entry));
    if (invalid.length > 0) {
      throw new BadRequestException(`Invalid IP or CIDR entries: ${invalid.join(', ')}`);
    }

    const merchant = await this.findOne(id);
    const before = { apiKeyIpAllowlist: merchant.apiKeyIpAllowlist ?? null };

    merchant.apiKeyIpAllowlist = cidrs.length ? [...new Set(cidrs)] : null;
    const updated = await this.merchantsRepo.save(merchant);

    await this.auditLogRepo.save({
      actor: id,
      action: 'API_KEY_IP_ALLOWLIST_UPDATED',
      resource: `merchant:${id}`,
      before,
      after: { apiKeyIpAllowlist: updated.apiKeyIpAllowlist },
    });

    return updated;
  }

  /**
   * Admin operation: extend the expiry of an existing API key.
   * Resets the 14-day reminder flag and writes an audit log entry.
   */
  async extendApiKeyExpiry(
    merchantId: string,
    newExpiresAt: Date,
    adminId: string,
  ): Promise<Merchant> {
    const maxExpiry = new Date(Date.now() + MAX_EXPIRY_MS);
    if (newExpiresAt <= new Date()) {
      throw new BadRequestException('newExpiresAt must be in the future');
    }
    if (newExpiresAt > maxExpiry) {
      throw new BadRequestException('newExpiresAt must not be more than 1 year from now');
    }

    const merchant = await this.findOne(merchantId);
    const previousExpiresAt = merchant.apiKeyExpiresAt;

    merchant.apiKeyExpiresAt = newExpiresAt;
    // Reset so the merchant gets a fresh 14-day warning before the new expiry
    merchant.apiKeyExpirySentAt = null;
    await this.merchantsRepo.save(merchant);

    await this.auditLogRepo.save({
      actor: adminId,
      action: 'api_k