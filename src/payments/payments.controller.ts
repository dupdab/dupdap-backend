import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Query,
  UseGuards,
  UseFilters,
  Request,
  UseInterceptors,
  ParseUUIDPipe,
  ClassSerializerInterceptor,
  Res,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiOkResponse,
  ApiUnauthorizedResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiResponse,
  ApiParam,
  ApiSecurity,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { PaymentsService } from './payments.service';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { RefundPaymentDto } from './dto/refund-payment.dto';
import { BatchCreatePaymentDto, BatchPaymentResultDto } from './dto/batch-create-payment.dto';
import { PublicPaymentViewDto } from './dto/public-payment-view.dto';
import { PaymentStatsDto } from './dto/payment-stats.dto';
import { JwtAuthGuard } from '../auth/guards/jwt.guard';
import { Scopes } from '../auth/decorators/scopes.decorator';
import { PaymentsQueryDto } from './dto/payments-query.dto';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { Auditable } from '../audit/decorators/auditable.decorator';
import { TransactionLimitFilter } from './transaction-limit.filter';
import { PaymentCreationRateLimitService } from './payment-creation-rate-limit.service';

import { maskEmail } from './dto/public-payment-view.dto';

const DISPUTE_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
const DISPUTE_EVIDENCE_ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

@ApiTags('payments')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@UseGuards(JwtAuthGuard)
@UseFilters(TransactionLimitFilter)
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly paymentCreationRateLimit: PaymentCreationRateLimitService,
  ) {}

  @Post()
  @Scopes('payments:write')
  // Serializer must sit inside IdempotencyInterceptor so cached replays hold masked bodies
  @UseInterceptors(IdempotencyInterceptor, ClassSerializerInterceptor)
  @Auditable({ action: 'PAYMENT_CREATED', resource: 'payment' })
  @ApiOperation({ summary: 'Create a payment request' })
  @ApiOkResponse({ description: 'Payment created' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:write scope' })
  @ApiBadRequestResponse({ description: 'Validation failed' })
  @ApiResponse({ status: 429, description: 'Payment creation rate limit exceeded (Retry-After header set)' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async create(
    @Request() req: { user: { merchantId: string }; headers: Record<string, string | string[] | undefined> },
    @Body() dto: CreatePaymentDto,
  ) {
    await this.enforceCreationRateLimit(req);
    return this.paymentsService.create(req.user.merchantId, dto);
  }

  @Post('batch')
  @Scopes('payments:write')
  @UseInterceptors(IdempotencyInterceptor)
  @Auditable({ action: 'PAYMENT_BATCH_CREATED', resource: 'payment' })
  @ApiOperation({
    summary: 'Create up to 20 payment requests in a single contract invocation',
    description:
      'Mirrors the Soroban contract create_batch(). All inputs are validated before ' +
      'any payment is written — the entire batch reverts if any single entry is invalid.',
  })
  @ApiOkResponse({ type: BatchPaymentResultDto, description: 'IDs of all created payments' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:write scope' })
  @ApiBadRequestResponse({ description: 'Validation failed — entire batch rejected' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  createBatch(
    @Request() req: { user: { merchantId: string } },
    @Body() dto: BatchCreatePaymentDto,
  ): Promise<BatchPaymentResultDto> {
    return this.paymentsService.createBatch(req.user.merchantId, dto);
  }

  @Post(':id/disputes/:disputeId/evidence')
  @Scopes('payments:write')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: DISPUTE_EVIDENCE_MAX_BYTES } }))
  @Auditable({ action: 'DISPUTE_EVIDENCE_UPLOADED', resource: 'dispute' })
  @ApiOperation({
    summary: 'Upload dispute evidence file',
    description:
      'Attach proof (PDF, JPEG or PNG, up to 10 MB) to a chargeback dispute. ' +
      'The file is stored in S3 and a presigned URL is returned for admin review.',
  })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiParam({ name: 'disputeId', description: 'Dispute UUID' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
      required: ['file'],
    },
  })
  @ApiOkResponse({ description: 'Evidence uploaded; presigned URL returned' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:write scope' })
  @ApiNotFoundResponse({ description: 'Payment or dispute not found' })
  @ApiBadRequestResponse({ description: 'Missing file, unsupported type, or file exceeds 10 MB' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async uploadDisputeEvidence(
    @Request() req: { user: { merchantId: string } },
    @Param('id', ParseUUIDPipe) id: string,
    @Param('disputeId', ParseUUIDPipe) disputeId: string,
    @UploadedFile()
    file?: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    if (!file) {
      throw new BadRequestException('Evidence file is required');
    }
    if (!DISPUTE_EVIDENCE_ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Unsupported file type. Allowed: PDF, JPEG, PNG');
    }
    if (file.size > DISPUTE_EVIDENCE_MAX_BYTES) {
      throw new BadRequestException('Evidence file exceeds the 10 MB limit');
    }
    return this.paymentsService.uploadDisputeEvidence(
      id,
      disputeId,
      req.user.merchantId,
      file,
    );
  }

  @Get()
  @Scopes('payments:read')
  @UseInterceptors(ClassSerializerInterceptor)
  @ApiOperation({ summary: 'List all payments' })
  @ApiQuery({ name: 'page', required: false, type: Number, description: 'Page number (>= 1)' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Page size (1-100)' })
  @ApiOkResponse({ description: 'Paginated payments' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:read scope' })
  @ApiBadRequestResponse({ description: 'Invalid pagination parameters' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  findAll(@Request() req: { user: { merchantId: string } }, @Query() pagination: PaymentsQueryDto) {
    return this.paymentsService.findAll(req.user.merchantId, pagination.page, pagination.limit);
  }

  @Get('stats')
  @Scopes('payments:read')
  @ApiOperation({ summary: 'Payment statistics' })
  @ApiOkResponse({ type: PaymentStatsDto, isArray: true, description: 'Aggregated stats' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:read scope' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  getStats(@Request() req: { user: { merchantId: string } }) {
    return this.paymentsService.getStats(req.user.merchantId);
  }

  @Get(':id/history')
  @Scopes('payments:read')
  @ApiOperation({ summary: 'Get immutable payment status history' })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiOkResponse({ description: 'Event log ordered by timestamp' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  getHistory(@Request() req: { user: { merchantId: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.getHistory(id, req.user.merchantId);
  }

  @Get(':id')
  @Scopes('payments:read')
  @UseInterceptors(ClassSerializerInterceptor)
  @ApiOperation({ summary: 'Get payment by ID' })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiOkResponse({ description: 'Payment detail' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:read scope' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  findOne(@Request() req: { user: { merchantId: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.findOne(id, req.user.merchantId);
  }

  @Get(':id/receipt')
  @Scopes('payments:read')
  @ApiOperation({
    summary: 'Download an HTML receipt for a payment',
    description:
      'Returns a printable HTML receipt containing the payment ID, amount, date, merchant name and status.',
  })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiOkResponse({ description: 'HTML receipt', content: { 'text/html': {} } })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:read scope' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async receipt(
    @Request() req: { user: { merchantId: string } },
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const payment = await this.paymentsService.findOne(id, req.user.merchantId);
    const merchantName = payment?.merchant?.businessName ?? payment?.merchantId ?? 'Unknown merchant';
    const amount = payment?.amountUsd ?? '0';
    const date = payment?.createdAt ? new Date(payment.createdAt).toISOString() : '';
    const status = payment?.status ?? 'unknown';
    const escape = (value: unknown) =>
      String(value ?? '').replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
      );
    const html = `<!DOCTYPE html>
<html lang="en"

/* … truncated 72 chars — edit only what you need near the top … */
