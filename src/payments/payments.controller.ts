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
  UnprocessableEntityException,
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
import { CsvHeaderTooLongError, sanitizeCsvHeaders } from './payment-import.csv';

const DISPUTE_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
const DISPUTE_EVIDENCE_ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

const XLM_RATE_CACHE_TTL_MS = 30_000;

@ApiTags('payments')
@ApiBearerAuth('bearer')
@ApiSecurity('api-key')
@UseGuards(JwtAuthGuard)
@UseFilters(TransactionLimitFilter)
@Controller('payments')
export class PaymentsController {
  private xlmRateCache: { rate: number; validUntil: number } | null = null;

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

  @Get('quote')
  @Scopes('payments:read')
  @ApiOperation({
    summary: 'Preview the XLM amount for a given USD amount',
    description:
      'Returns the current XLM rate and estimated XLM amount for a USD amount ' +
      'without creating a payment. The rate is cached for 30 seconds.',
  })
  @ApiQuery({
    name: 'amountUsd',
    required: true,
    type: String,
    description: 'USD amount to convert (e.g. 25.00)',
    example: '25.00',
  })
  @ApiOkResponse({ description: 'Estimated XLM amount and current rate' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:read scope' })
  @ApiBadRequestResponse({ description: 'Invalid amountUsd' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async quote(@Query('amountUsd') amountUsdRaw: string) {
    const amountUsd = Number(amountUsdRaw);
    if (!amountUsdRaw || !Number.isFinite(amountUsd) || amountUsd <= 0) {
      throw new BadRequestException('amountUsd must be a positive number');
    }

    const now = Date.now();
    if (!this.xlmRateCache || this.xlmRateCache.validUntil <= now) {
      const rate = await this.paymentsService.getXlmRate();
      this.xlmRateCache = { rate, validUntil: now + XLM_RATE_CACHE_TTL_MS };
    }

    const { rate, validUntil } = this.xlmRateCache;
    const amountUsdc = amountUsd.toFixed(2);
    const estimatedXlm = amountUsd / rate;

    return {
      amountUsdc,
      xlmRate: rate,
      rateValidUntil: new Date(validUntil).toISOString(),
      estimatedXlm: estimatedXlm.toFixed(7),
    };
  }

  @Post('batch')
  @Scopes('payments:write')
  // No request-level IdempotencyInterceptor here: idempotency is checked per
  // item in PaymentsService.createBatch so one duplicate cannot replay (and
  // silently drop) the whole batch (#1205).
  @Auditable({ action: 'PAYMENT_BATCH_CREATED', resource: 'payment' })
  @ApiOperation({
    summary: 'Create up to 20 payment requests in a single contract invocation',
    description:
      'Mirrors the Soroban contract create_batch(). All inputs are validated before ' +
      'any payment is written — the entire batch reverts if any single entry is invalid. ' +
      'Idempotency is per item: duplicates (same item idempotencyKey, or same X-Request-ID ' +
      'and item contents) return their cached result with duplicate=true while new items are created.',
  })
  @ApiOkResponse({ type: BatchPaymentResultDto, description: 'IDs of all created payments' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:write scope' })
  @ApiBadRequestResponse({ description: 'Validation failed — entire batch rejected' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  createBatch(
    @Request() req: { user: { merchantId: string }; headers?: Record<string, string | string[] | undefined> },
    @Body() dto: BatchCreatePaymentDto,
  ): Promise<BatchPaymentResultDto> {
    const requestId = req.headers?.['x-request-id'];
    const validRequestId =
      typeof requestId === 'string' && requestId.length > 0 && requestId.length <= 200 ? requestId : undefined;
    return this.paymentsService.createBatch(req.user.merchantId, dto, validRequestId);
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

  @Post('import')
  @Scopes('payments:write')
  @Auditable({ action: 'PAYMENT_IMPORTED', resource: 'payment' })
  @ApiOperation({
    summary: 'Import payments from CSV',
    description:
      'Two-phase import: every row is validated before any payment is written. ' +
      'If any row is missing a required field (amount, reference), the entire import ' +
      'is rejected with 422 and no rows are imported.',
  })
  @ApiOkResponse({ description: 'All rows imported' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:write scope' })
  @ApiBadRequestResponse({ description: 'Malformed CSV payload' })
  @ApiResponse({
    status: 422,
    description:
      'One or more rows are missing required fields, or a column header exceeds 100 characters; no rows were imported',
  })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async importCsv(
    @Request() req: { user: { merchantId: string } },
    @Body() body: { csv?: string },
  ) {
    const csv = typeof body?.csv === 'string' ? body.csv : '';
    const lines = csv
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) {
      throw new UnprocessableEntityException({
        message: 'CSV import rejected: no rows found',
        errors: [],
      });
    }

    // Headers are untrusted: strip formula prefixes / control characters and
    // reject over-long values before they reach lookups, logs or errors (#1206).
    let header: string[];
    try {
      header = sanitizeCsvHeaders(lines[0].split(',')).map((h) => h.toLowerCase());
    } catch (error) {
      if (error instanceof CsvHeaderTooLongError) {
        throw new UnprocessableEntityException({ message: `CSV import rejected: ${error.message}`, errors: [] });
      }
      throw error;
    }
    const amountIdx = header.indexOf('amount');
    const referenceIdx = header.indexOf('reference');

    if (amountIdx === -1 || referenceIdx === -1) {
      throw new UnprocessableEntityException({
        message: 'CSV import rejected: header must include amount and reference columns',
        errors: [],
      });
    }

    const dataLines = lines.slice(1);
    const rowErrors: Array<{ row: number; missingFields: string[] }> = [];
    const parsedRows: Array<{ amount: string; reference: string }> = [];

    dataLines.forEach((line, index) => {
      // Row numbers are 1-based and count the header as row 1.
      const rowNumber = index + 2;
      const cells = line.split(',').map((c) => c.trim());
      const amount = cells[amountIdx] ?? '';
      const reference = cells[referenceIdx] ?? '';
      const missingFields: string[] = [];
      if (!amount) missingFields.push('amount');
      if (!reference) missingFields.push('reference');
      if (missingFields.length > 0) {
        rowErrors.push({ row: rowNumber, missingFields });
      } else {
        parsedRows.push({ amount, reference });
      }
    });

    if (rowErrors.length > 0) {
      throw new UnprocessableEntityException({
        message: 'CSV import rejected: one or more rows are missing required fields',
        errors: rowErrors,
      });
    }

    // Phase 2: all rows validated — import them all.
    const imported = [];
    for (const row of parsedRows) {
      imported.push(
        await this.paymentsService.create(req.user.merchantId, {
          amountUsd: row.amount,
          reference: row.reference,
        } as CreatePaymentDto),
      );
    }

    return { imported: imported.length, payments: imported };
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
  @ApiOperation({
    summary: 'Payment statistics',
    description:
      'Returns aggregated payment stats. Optionally filter by an ISO 8601 date range ' +
      'using dateFrom and dateTo; when omitted, all-time stats are returned.',
  })
  @ApiQuery({
    name: 'dateFrom',
    required: false,
    type: String,
    description: 'Start of date range (ISO 8601, inclusive)',
    example: '2024-01-01T00:00:00.000Z',
  })
  @ApiQuery({
    name: 'dateTo',
    required: false,
    type: String,
    description: 'End of date range (ISO 8601, inclusive)',
    example: '2024-12-31T23:59:59.999Z',
  })
  @ApiOkResponse({ type: PaymentStatsDto, isArray: true, description: 'Aggregated stats' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:read scope' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async stats(
    @Request() req: { user: { merchantId: string } },
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.paymentsService.getStats(req.user.merchantId, dateFrom, dateTo);
  }

  @Get(':id/receipt')
  @Scopes('payments:read')
  @ApiOperation({
    summary: 'Download payment receipt',
    description: 'Returns an HTML receipt for the specified payment.',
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
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Receipt ${escape(payment?.id)}</title>
<style>
body { font-family: system-ui, sans-serif; margin: 2rem; color: #111; }
h1 { font-size: 1.25rem; }
table { border-collapse: collapse; min-width: 320px; }
th, td { text-align: left; padding: 0.5rem 1rem; border-bottom: 1px solid #ddd; }
th { width: 40%; color: #555; font-weight: 600; }
</style>
</head>
<body>
<h1>Payment Receipt</h1>
<table>
<tr><th>Payment ID</th><td>${escape(payment?.id)}</td></tr>
<tr><th>Amount (USD)</th><td>${escape(amount)}</td></tr>
<tr><th>Date</th><td>${escape(date)}</td></tr>
<tr><th>Merchant</th><td>${escape(merchantName)}</td></tr>
<tr><th>Status</th><td>${escape(status)}</td></tr>
</table>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${payment?.id ?? id}.html"`);
    res.send(html);
  }

  @Post(':id/cancel')
  @Scopes('payments:write')
  @UseInterceptors(ClassSerializerInterceptor)
  @Auditable({ action: 'PAYMENT_CANCELLED', resource: 'payment' })
  @ApiOperation({ summary: 'Cancel a pending payment' })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiOkResponse({ description: 'Payment cancelled' })
  @ApiResponse({
    status: 409,
    description: 'A linked settlement is still PENDING or PROCESSING — body: { code: "SETTLEMENT_IN_PROGRESS", settlementId }',
  })
  cancel(@Request() req: { user: { merchantId: string } }, @Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.cancel(id, req.user.merchantId);
  }

  @Post(':id/refund')
  @Scopes('payments:write')
  @UseInterceptors(ClassSerializerInterceptor)
  @Auditable({ action: 'PAYMENT_REFUNDED', resource: 'payment' })
  @ApiOperation({ summary: 'Initiate a refund for a settled payment' })
  @ApiParam({ name: 'id', description: 'Payment UUID' })
  @ApiOkResponse({ description: 'Refund successful' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT / API key' })
  @ApiForbiddenResponse({ description: 'API key missing payments:write scope' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  @ApiBadRequestResponse({ description: 'Refund not possible' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  refund(
    @Request() req: { user: { merchantId: string } },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefundPaymentDto,
  ) {
    return this.paymentsService.refund(id, req.user.merchantId, dto);
  }

  /**
   * Enforces the per-API-key payment creation rate limit (#809). Requests
   * without an API key (bearer JWT sessions) are not limited here.
   */
  private async enforceCreationRateLimit(req: {
    user: { merchantId: string };
    headers: Record<string, string | string[] | undefined>;
  }): Promise<void> {
    const rawKey = req.headers['x-api-key'];
    const apiKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (typeof apiKey !== 'string' || apiKey.trim().length === 0) return;
    await this.paymentCreationRateLimit.checkAndIncrement(apiKey.trim());
  }
}

@ApiTags('payments')
@Controller('pay')
export class PublicPaymentController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get(':reference')
  @ApiOperation({ summary: 'Get payment details by reference (public)' })
  @ApiParam({ name: 'reference', example: 'PAY-abc123' })
  @ApiOkResponse({ type: PublicPaymentViewDto, description: 'Public payment view' })
  @ApiNotFoundResponse({ description: 'Unknown reference' })
  @ApiResponse({ status: 410, description: 'QR code expired' })
  @ApiResponse({ status: 500, description: 'Internal server error' })
  async getByReference(@Param('reference') reference: string): Promise<PublicPaymentViewDto> {
    // Intentionally unscoped: only the unauthenticated pay page may call this. Authenticated callers must scope by merchantId (#853).
    const payment = await this.paymentsService.findByReference(reference);
    return PublicPaymentViewDto.from(payment);
  }
}
