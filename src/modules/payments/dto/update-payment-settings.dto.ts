import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpdatePaymentSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  bankName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  accountTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  accountNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  iban?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;

  // The decoded QR content (so payers get a crisp re-rendered QR). Allow empty
  // string to clear it.
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  qrData?: string;

  // Membership-only fee (PKR) per registration type, for registrations with no takaful plan.
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  membershipFeeStudent?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  membershipFeeIndividual?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  membershipFeeEmployee?: number;

  // Whether commission is paid on membership fees, per registration type.
  @IsOptional()
  @IsBoolean()
  membershipCommissionStudent?: boolean;

  @IsOptional()
  @IsBoolean()
  membershipCommissionIndividual?: boolean;

  @IsOptional()
  @IsBoolean()
  membershipCommissionEmployee?: boolean;
}
