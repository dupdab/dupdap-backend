import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString, IsUrl } from 'class-validator';
import { Transform } from 'class-transformer';
import { WEBHOOK_EVENTS_DOC } from '../webhook-events';

export class CreateWebhookDto {
  @ApiProperty({ example: 'https://example.com/webhooks/dupdub' })
  @IsString()
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  @Transform(({ value }) => value?.trim())
  url!: string;

  @ApiProperty({ type: [String], example: ['payment.refunded'], description: `Events: ${WEBHOOK_EVENTS_DOC}.` })
  @IsArray()
  @IsString({ each: true })
  events!: string[];

  @ApiPropertyOptional({ description: 'Optional shared secret for signing' })
  @IsOptional()
  @IsString()
  @Transform(({ value }) => value?.trim())
  secret?: string;
}
