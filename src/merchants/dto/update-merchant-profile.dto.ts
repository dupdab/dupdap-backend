import { IsOptional, IsString, Matches } from 'class-validator';

export class UpdateMerchantProfileDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, {
    message: 'INVALID_PHONE_FORMAT',
  })
  phone?: string;
}
