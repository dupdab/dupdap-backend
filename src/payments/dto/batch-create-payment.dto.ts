import {
  IsNumber,
  IsPositive,
  IsString,
  IsOptional,
  IsEmail,
  IsObject,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  IsNotEmpty,
  MinLength,
  Max,
  MaxLength,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaxJsonSize } from '../../common/decorators/max-json-size.decorator';

const MAX_AMOUNT_USD = 1_000_000;
const MAX_METADATA_BYTES = 4096;

export class BatchPaymentItemDto {
  @ApiProperty({ example: 50.0, description: 'Amount in USD — must be greater than 0' })
  @IsNumber()
  @IsPositive()
  @Max(MAX_AMOUNT_USD)
  amountUsd: number;

  @ApiProperty({ example: 'Order #123', description: 'Non-empty memo for this payment' })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @Transform(({ value }) => value?.trim())
  memo: string;

  @ApiPropertyOptional({ example: 'customer@example.com' })
  @IsOptional()
  @IsEmail()
  @Transform(({ value }) => value?.trim())
  customerEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  @MaxJsonSize(MAX_METADATA_BYTES, {
    message: `metadata must not exceed ${MAX_METADATA_BYTES} bytes when serialized`,
  })
  metadata?: Record<string, any>;

  @ApiPropertyOptional({ example: 30, description: 'Expiry in minutes (default 30, max 1440)' })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  @Max(1440)
  expiryMinutes?: number;

  @ApiPropertyOptional({
    example: 'order-123-attempt-1',
    maxLength: 200,
    description:
      'Per-item idempotency key. A repeated key returns the cached result for that item only; ' +
      'other items in the batch are still created. When omitted, the item is keyed by the ' +
      'X-Request-ID header plus the item contents.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  idempotencyKey?: string;
}

export class BatchCreatePaymentDto {
  @ApiProperty({
    type: [BatchPaymentItemDto],
    description: 'Between 1 and 20 payment requests; new items are created atomically, duplicates are answered per item',
    minItems: 1,
    maxItems: 20,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20, { message: 'payments must contain no more than 20 items' })
  @ValidateNested({ each: true })
  @Type(() => BatchPaymentItemDto)
  payments: BatchPaymentItemDto[];
}

export class BatchPaymentResultItemDto {
  @ApiProperty({ description: 'ID of the created payment' })
  paymentId: string;

  @ApiProperty({ description: 'Public reference of the created payment' })
  reference: string;

  @ApiProperty({ description: 'SEP-0007 Stellar payment URI for this payment' })
  stellarUri: string;

  @ApiProperty({ description: 'QR code (data URL) encoding the Stellar URI' })
  qrCode: string;

  @ApiProperty({
    description: 'True when this item was a duplicate and the cached result of the original request is returned',
  })
  duplicate: boolean;
}

export class BatchPaymentResultDto {
  @ApiProperty({ description: 'IDs of all created payments in order' })
  paymentIds: string[];

  @ApiProperty({ description: 'Total number of items in the response (created + duplicate)' })
  count: number;

  @ApiProperty({ description: 'Number of payments newly created by this request' })
  createdCount: number;

  @ApiProperty({ description: 'Number of items answered from the idempotency cache' })
  duplicateCount: number;

  @ApiProperty({
    type: [BatchPaymentResultItemDto],
    description: 'Per-item results, including the Stellar URI and QR code of each payment',
  })
  items: BatchPaymentResultItemDto[];
}
