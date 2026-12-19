import { IsBoolean, IsOptional } from 'class-validator';

export class NotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  pushEnabled?: boolean;

  // TODO(#1279): SMS notifications are not implemented yet (sms.processor.ts is a stub).
  // Re-add smsEnabled once SMS delivery via Twilio/Africa's Talking is implemented.
}
