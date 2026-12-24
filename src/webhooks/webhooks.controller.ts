import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards, HttpException, HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUrl, Max, Min } from 'class-validator';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { WebhooksService } from './webhooks.service';
import { WEBHOOK_EVENTS_DOC } from './webhook-events';

const DEFAULT_MAX_WEBHOOK_ENDPOINTS_PER_MERCHANT = 10;

function getMaxWebhookEndpointsPerMerchant(): number {
  const raw = process.env.MAX_WEBHOOK_ENDPOINTS_PER_MERCHANT;
  const parsed = raw !== undefined ? parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_WEBHOOK_ENDPOINTS_PER_MERCHANT;
}

export class CreateWebhookDto {
  @ApiProperty({ example: 'https://example.com/hooks/payments' })
  @IsUrl()
  url: string;

  @ApiProperty({
    example: ['payment.refunded', 'payment.*'],
    description:
      'Event subscriptions. Each entry is matched against the emitted event name. ' +
      'An exact name (e.g. `payment.refunded`) matches only that event. ' +
      'A glob pattern using `*` matches any sequence of characters (e.g. `payment.*` ' +
      'matches `payment.refunded`, `payment.failed`, etc.; `*` alone matches every event). ' +
      `Events: ${WEBHOOK_EVENTS_DOC}.`,
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  events: string[];

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class SendTestWebhookDto {
  @ApiProperty({
    required: false,
    description: 'Target a single webhook endpoint by id instead of all subscribed endpoints.',
  })
  @IsOptional()
  @IsString()
  webhookId?: string;
}

export class UpdateWebhookDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUrl()
  url?: string;

  @ApiProperty({
    required: false,
    example: ['payment.*'],
    description:
      'Event subscriptions. Exact names match only that event; glob patterns with `*` ' +
      `match any sequence of characters (e.g. \`payment.*\`). Events: ${WEBHOOK_EVENTS_DOC}.`,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  events?: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiProperty({
    required: false,
    minimum: 3000,
    maximum: 30000,
    default: 10000,
    description: 'Outbound delivery timeout in milliseconds (3000–30000, default 10000).',
  })
  @IsOptional()
  @IsInt()
  @Min(3000)
  @Max(30000)
  timeoutMs?: number;
}

@ApiTags('webhooks')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('webhooks')
@ApiOperation({
  summary: 'Manage webhook subscriptions',
  description:
    'Webhook event subscriptions support exact matching and glob-style patterns. ' +
    'An entry without `*` matches only the identical event name. An entry containing ' +
    '`*` is treated as a glob where `*` matches any sequence of characters ' +
    '(e.g. `payment.*` matches `payment.refunded` and `payment.failed`). ' +
    `Events: ${WEBHOOK_EVENTS_DOC}.`,
})
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Get()
  @ApiOperation({ summary: 'List webhooks' })
  findAll() {
    return this.webhooksService.findAll();
  }

  @Get('merchant/:merchantId')
  async listByMerchant(@Param('merchantId') merchantId: string) {
    return this.webhooksService.findByMerchant(merchantId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a webhook subscription' })
  async create(@Body() dto: CreateWebhookDto) {
    const merchantId = (dto as any)?.merchantId;
    if (merchantId) {
      const existing = await this.webhooksService.findByMerchant(merchantId);
      const max = getMaxWebhookEndpointsPerMerchant();
      if (existing.length >= max) {
        throw new HttpException(
          `Webhook endpoint limit reached: a merchant may register at most ${max} webhook endpoints`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    return this.webhooksService.create(dto);
  }

  @Post('test')
  @ApiOperation({
    summary: 'Send a signed webhook.test event to subscribed webhooks',
    description:
      'Delivers a signed `webhook.test` event only to active webhooks subscribed to ' +
      '`webhook.test` or to all events (`*`). Pass `webhookId` to target a single endpoint.',
  })
  async sendTest(@Body() dto: SendTestWebhookDto) {
    return this.webhooksService.sendTestEvent(dto?.webhookId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a webhook subscription' })
  update(@Param('id') id: string, @Body() dto: UpdateWebhookDto) {
    return this.webhooksService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a webhook subscription' })
  remove(@Param('id') id: string) {
    return this.webhooksService.remove(id);
  }

  @Post(':id/reset-circuit')
  @ApiOperation({ summary: 'Manually reset the circuit breaker for a webhook endpoint' })
  resetCircuit(@Param('id') id: string) {
    return this.webhooksService.resetCircuit(id);
  }
}
