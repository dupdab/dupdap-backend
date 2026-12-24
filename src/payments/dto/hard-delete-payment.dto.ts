import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';

/** Required explanation for permanently deleting a payment (#1210). Recorded in the audit log. */
export class HardDeletePaymentDto {
  @ApiProperty({
    example: 'Duplicate test payment created by integration bug INC-123; never shown to a customer.',
    minLength: 20,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(20, { message: 'justification must be at least 20 characters' })
  @MaxLength(1000)
  justification: string;
}
