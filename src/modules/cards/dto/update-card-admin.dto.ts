import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { CardStatus } from '../enums/card-status.enum';

/**
 * Admin correction of a smart card. Every field is optional; only the fields
 * sent are changed. `expiresAt: null` clears the expiry date.
 */
export class UpdateCardAdminDto {
  @IsOptional()
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z0-9-]{4,32}$/, {
    message:
      'cardNumber may only contain letters, digits and dashes (4 to 32 characters)',
  })
  cardNumber?: string;

  @IsOptional()
  @IsEnum(CardStatus)
  status?: CardStatus;

  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}
