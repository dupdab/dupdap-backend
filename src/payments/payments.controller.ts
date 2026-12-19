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
  UnprocessableEntityException,
} from '@nestjs/common';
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
    description: 'One or more rows are missing required fields; no rows were imported',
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

    const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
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

/* … truncated 3871 chars — edit only what you need near the top … */
