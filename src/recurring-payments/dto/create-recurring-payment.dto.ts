import { IsNumber, IsPositive, IsInt, Min, Max, IsString, IsOptional, IsDateString, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const MAX_AMOUNT_USD = 1_000_000;
const MAX_INTERVAL_DAYS = 365;
const MAX_INTERVAL_MONTHS = 12;

export class CreateRecurringPaymentDto {
  @ApiProperty({ example: 25.0 })
  @IsNumber()
  @IsPositive()
  @Max(MAX_AMOUNT_USD)
  amountUsd: number;

  @ApiPropertyOptional({
    example: 7,
    description: 'Days between charges (1–365). Provide either intervalDays or intervalMonths.',
  })
  @ValidateIf((dto: CreateRecurringPaymentDto) => dto.intervalMonths === undefined || dto.intervalDays !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_INTERVAL_DAYS)
  intervalDays?: number;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Calendar months between charges (1–12), anchored to the UTC day of startAt. ' +
      'When a month is shorter than that day (e.g. the 31st), the charge runs on its last day.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_INTERVAL_MONTHS)
  intervalMonths?: number;

  @ApiPropertyOptional({ example: 'Monthly plan' })
  @IsOptional()
  @IsString()
  @Transform(({ value }) => value?.trim())
  description?: string;

  @ApiPropertyOptional({ description: 'First charge time (ISO 8601). Defaults to now.' })
  @IsOptional()
  @IsDateString()
  startAt?: string;
}
