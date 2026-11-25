import { Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  CommissionBeneficiaryType,
  CommissionEventType,
  EcommercePayoutStatus,
  EcommerceSourceType,
} from '../enums/commission-sync.enums';

/** Body of POST /integrations/ecommerce/commission-events (design 16.2). */
export class CommissionEventDto {
  @IsUUID()
  eventId: string;

  @IsIn(Object.values(CommissionEventType))
  eventType: CommissionEventType;

  @IsISO8601()
  occurredAt: string;

  @IsIn(Object.values(CommissionBeneficiaryType))
  beneficiaryType: CommissionBeneficiaryType;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  beneficiaryId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  lineId: string;

  @IsIn(Object.values(EcommerceSourceType))
  sourceType: EcommerceSourceType;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sourceRef: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  buyerHolderId: string | null;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  subjectName: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  baseAmount: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;
}

/** Body of POST .../ecommerce-payouts/:id/mark-paid. */
export class MarkPayoutPaidDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  reference: string;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  proofUrl?: string;
}

/** Body of POST .../ecommerce-payouts/:id/reject. */
export class RejectPayoutDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;
}

/** Query for admin payout lists. */
export class ListPayoutsQueryDto {
  @IsOptional()
  @IsIn(Object.values(EcommercePayoutStatus))
  status?: EcommercePayoutStatus;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** Query for beneficiary line lists (school and franchise dashboards). */
export class ListLinesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;
}
