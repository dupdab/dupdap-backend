import {
  Controller,
  Post,
  Param,
  Body,
  Get,
  Query,
  UseGuards,
  NotFoundException,
  Req,
  Res,
  ParseUUIDPipe,
  BadRequestException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { MerchantRole } from '../merchants/entities/merchant.entity';
import { AdminTwoFactorGuard } from '../auth/guards/admin-two-factor.guard';
import { IpAllowlistGuard } from '../security/ip-allowlist.guard';
import { SettlementsService } from './settlements.service';
import { SettlementCsvExportService } from './settlement-csv-export.service';
import { Settlement, SettlementStatus } from './entities/settlement.entity';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

interface ApproveRejectBody {
  adminId: string;
}

interface BulkApproveBody {
  adminId: string;
  settlementIds: string[];
}

/** Maximum number of settlement IDs accepted by a single bulk approval request (#1218). */
export const MAX_BULK_APPROVE_IDS = 100;

interface PaginatedSettlementsDto {
  data: Settlement[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

@ApiTags('admin.settlements')
@ApiBearerAuth()
@UseGuards(IpAllowlistGuard, JwtAuthGuard, AdminTwoFactorGuard, RolesGuard)
@Roles(MerchantRole.ADMIN, MerchantRole.SUPERADMIN)
@Controller({ path: 'admin/settlements', version: '1' })
export class AdminSettlementsController {
  constructor(
    private readonly settlementsService: SettlementsService,
    @InjectRepository(AuditLog)
    private readonly auditLogRepo: Repository<AuditLog>,
    private readonly csvExports: SettlementCsvExportService,
  ) {}

  @Get('export/:merchantId')
  @ApiOperation({
    summary: 'Export a merchant\'s settlements as CSV with full bank account numbers (audited)',
    description:
      'Unlike the merchant export, account numbers are not masked. Every call is recorded in the audit log.',
  })
  @ApiParam({ name: 'merchantId', description: 'Merchant UUID' })
  @ApiQuery({ name: 'from', required: false, description: 'YYYY-MM-DD' })
  @ApiQuery({ name: 'to', required: false, description: 'YYYY-MM-DD' })
  async exportFull(
    @Param('merchantId', ParseUUIDPipe) merchantId: string,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Req() req: Request & { user?: { id?: string; email?: string } },
    @Res() res: Response,
  ) {
    const actor = req.user?.id ?? req.user?.email ?? 'unknown-admin';
    const { csv } = await this.csvExports.adminExport(merchantId, from, to, actor, req.ip);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="settlements-${merchantId}.csv"`);
    res.send(csv);
  }

  @Post(':id/approve')
  @Roles(MerchantRole.SUPERADMIN)
  @ApiOperation({ summary: 'Approve a pending-approval settlement and enqueue it for processing (SUPERADMIN only)' })
  @ApiParam({ name: 'id', description: 'Settlement UUID' })
  @ApiResponse({ status: 200, description: 'Settlement approved and enqueued' })
  @ApiResponse({ status: 403, description: 'SUPERADMIN role required' })
  @ApiResponse({ status: 404, description: 'Settlement not found' })
  @ApiResponse({ status: 400, description: 'Settlement is not pending approval' })
  async approve(
    @Param('id') id: string,
    @Body() body: ApproveRejectBody,
  ) {
    const adminId = body.adminId;
    if (!adminId) throw new NotFoundException('adminId is required');
    return this.settlementsService.approveSettlement(id, adminId);
  }

  @Post('bulk/approve')
  @Roles(MerchantRole.SUPERADMIN)
  @ApiOperation({ summary: 'Approve up to 100 pending-approval settlements in one request (SUPERADMIN only)' })
  @ApiResponse({ status: 200, description: 'Bulk approval result with total approved count' })
  @ApiResponse({ status: 400, description: 'Too many settlement IDs (max 100) or invalid payload' })
  @ApiResponse({ status: 403, description: 'SUPERADMIN role required' })
  async bulkApprove(@Body() body: BulkApproveBody) {
    const adminId = body?.adminId;
    if (!adminId) throw new NotFoundException('adminId is required');

    const settlementIds = Array.isArray(body?.settlementIds) ? body.settlementIds : [];
    if (settlementIds.length === 0) {
      throw new BadRequestException('settlementIds must contain at least one settlement ID');
    }
    if (settlementIds.length > MAX_BULK_APPROVE_IDS) {
      throw new BadRequestException(
        `Cannot approve more than ${MAX_BULK_APPROVE_IDS} settlements per request`,
      );
    }

    const results = await this.settlementsService.bulkApproveSettlements(settlementIds, adminId);
    return { totalApproved: results.approvedCount, results: results.results };
  }

  @Post(':id/reject')
  @Roles(MerchantRole.SUPERADMIN)
  @ApiOperation({ summary: 'Reject a pending-approval settlement and notify the merchant (SUPERADMIN only)' })
  @ApiParam({ name: 'id', description: 'Settlement UUID' })
  @ApiResponse({ status: 200, description: 'Settlement rejected and merchant notified' })
  @ApiResponse({ status: 403, description: 'SUPERADMIN role required' })
  @ApiResponse({ status: 404, description: 'Settlement not found' })
  @ApiResponse({ status: 400, description: 'Settlement is not pending approval' })
  async reject(
    @Param('id') id: string,
    @Body() body: ApproveRejectBody,
  ) {
    const adminId = body.adminId;
    if (!adminId) throw new NotFoundException('adminId is required');
    return this.settlementsService.rejectSettlement(id, adminId);
  }

  @Get()
  @ApiOperation({ summary: 'List settlements for admin review (paginated, filterable)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'merchantId', required: false, type: String })
  @ApiQuery({ name: 'requiresApproval', required: false, type: Boolean })
  @ApiQuery({
    name: 'dateField',
    required: false,
    enum: ['created', 'completed'],
    description:
      'Date column used by the from/to range filter: `created` (createdAt, default) or `completed` (completedAt)',
  })
  @ApiQuery({ name: 'from', required: false, type: String, description: 'ISO date lower bound (inclusive)' })
  @ApiQuery({ name: 'to', required: false, type: String, description: 'ISO date upper bound (inclusive)' })
  @ApiResponse({ status: 200, description: 'Paginated settlements' })
  async list(
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('status') status?: SettlementStatus,
    @Query('merchantId') merchantId?: string,
    @Query('requiresApproval') requiresApproval?: string,
    @Query('dateField') dateField?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<PaginatedSettlementsDto> {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
    return this.settlementsService.findAllAdmin({
      page: pageNum,
      limit: limitNum,
      status,
      merchantId,
      requiresApproval:
        requiresApproval === 'true'
          ? true
          : requiresApproval === 'false'
          ? false
          : undefined,
      dateField: dateField === 'completed' ? 'completed' : 'created',
      from,
      to,
    });
  }
}
