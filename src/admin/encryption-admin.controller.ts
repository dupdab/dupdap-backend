import {
  Controller,
  Post,
  Body,
  UseGuards,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { MerchantRole } from '../merchants/entities/merchant.entity';
import { AdminTwoFactorGuard } from '../auth/guards/admin-two-factor.guard';
import { IpAllowlistGuard } from '../security/ip-allowlist.guard';
import { BlockchainWalletService } from '../blockchain-wallet/blockchain-wallet.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { CacheService } from '../cache/cache.service';
import { createHash, randomBytes } from 'node:crypto';

interface RotateKeyBody {
  actorId: string;
}

interface ConfirmRotateKeyBody {
  actorId: string;
  token: string;
}

interface RotationTokenRecord {
  actorId: string;
}

/** Rotation tokens are single-use and expire after 10 minutes (#1252). */
const ROTATION_TOKEN_PREFIX = 'admin:encryption:rotate:';
const ROTATION_TOKEN_TTL_SECONDS = 10 * 60;

@ApiTags('admin.encryption')
@ApiBearerAuth()
@UseGuards(IpAllowlistGuard, JwtAuthGuard, AdminTwoFactorGuard, RolesGuard)
@Roles(MerchantRole.SUPERADMIN)
@Controller({ path: 'admin/encryption', version: '1' })
export class EncryptionAdminController {
  constructor(
    private readonly walletService: BlockchainWalletService,
    @InjectRepository(AuditLog)
    private readonly auditLogRepo: Repository<AuditLog>,
    private readonly cache: CacheService,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  @Post('rotate-key/prepare')
  @ApiOperation({
    summary: 'Prepare a wallet encryption key rotation and return a short-lived confirmation token (SUPERADMIN only)',
  })
  @ApiResponse({ status: 201, description: 'Rotation token issued' })
  @ApiResponse({ status: 403, description: 'SUPERADMIN role required' })
  async prepareRotateKey(@Body() body: RotateKeyBody) {
    const actorId = body?.actorId;
    if (!actorId) throw new NotFoundException('actorId is required');

    const token = randomBytes(32).toString('base64url');
    const record: RotationTokenRecord = { actorId };
    await this.cache.set(`${ROTATION_TOKEN_PREFIX}${this.hashToken(token)}`, record, {
      ttlSeconds: ROTATION_TOKEN_TTL_SECONDS,
    });

    await this.auditLogRepo.save(
      this.auditLogRepo.create({
        actor: actorId,
        action: 'ENCRYPTION_KEY_ROTATION_PREPARED',
        resource: 'blockchain_wallets',
        before: null,
        after: { expiresInSeconds: ROTATION_TOKEN_TTL_SECONDS },
        ip: undefined,
      }),
    );

    return { token, expiresInSeconds: ROTATION_TOKEN_TTL_SECONDS };
  }

  @Post('rotate-key/confirm')
  @ApiOperation({
    summary: 'Confirm a prepared wallet encryption key rotation using its token (SUPERADMIN only)',
  })
  @ApiResponse({ status: 201, description: 'Key rotation completed' })
  @ApiResponse({ status: 400, description: 'Invalid or expired rotation token' })
  @ApiResponse({ status: 403, description: 'SUPERADMIN role required' })
  async confirmRotateKey(@Body() body: ConfirmRotateKeyBody) {
    const actorId = body?.actorId;
    if (!actorId) throw new NotFoundException('actorId is required');
    if (!body?.token) throw new BadRequestException('token is required');

    const key = `${ROTATION_TOKEN_PREFIX}${this.hashToken(body.token)}`;
    const record = await this.cache.get<RotationTokenRecord>(key);
    if (!record || record.actorId !== actorId) {
      throw new BadRequestException('Invalid or expired rotation token');
    }
    await this.cache.del(key);

    const result = await this.walletService.reencryptWallets(actorId);

    await this.auditLogRepo.save(
      this.auditLogRepo.create({
        actor: actorId,
        action: 'ENCRYPTION_KEY_ROTATED',
        resource: 'blockchain_wallets',
        before: null,
        after: {
          rotated: result.rotated,
          skipped: result.skipped,
          keyVersion: result.keyVersion,
        },
        ip: undefined,
      }),
    );

    return result;
  }
}
