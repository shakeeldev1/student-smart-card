import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  IsIn,
} from 'class-validator';
import { Gender } from '../../students/enums/gender.enum';
import { BloodGroup, BLOOD_GROUP_VALUES } from '../../students/enums/blood-group.enum';
import { NomineeRelationship } from '../enums/nominee-relationship.enum';
import { normalizeDigits } from '../../../common/transforms/normalize-digits.transform';
import {
  MAX_PRODUCT_VARIANT,
  MIN_PRODUCT_VARIANT,
} from '../../../common/insurance/coverage.util';

export class CreateIndividualApplicationDto {
  @IsString()
  @MaxLength(150)
  fullName: string;

  /** Optional franchise/referral code the applicant registered under. */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  franchiseCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  fatherName?: string;

  @IsDateString()
  dateOfBirth: string;

  @IsEnum(Gender)
  gender: Gender;
  @IsIn(BLOOD_GROUP_VALUES)
  bloodGroup: BloodGroup;

  @Transform(normalizeDigits)
  @Matches(/^\d{13}$/, { message: 'cnicNumber must be a 13-digit number' })
  cnicNumber: string;

  @IsOptional()
  @Transform(normalizeDigits)
  @Matches(/^(?:\+?92|0)?3\d{9}$/, {
    message: 'contactNumber must be a valid Pakistan mobile number',
  })
  contactNumber?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  province?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  region?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  tehsil?: string;

  // EFU takaful product variant (1–10). Required unless the registration is
  // membership-only (planOptIn = false): it sets the coverage and the fee.
  @ValidateIf((o: { planOptIn?: boolean }) => o.planOptIn !== false)
  @Type(() => Number)
  @IsInt()
  @Min(MIN_PRODUCT_VARIANT)
  @Max(MAX_PRODUCT_VARIANT)
  productVariant?: number;

  // False = membership only (no plan, no fee). Defaults to a plan holder.
  @IsOptional()
  @IsBoolean()
  planOptIn?: boolean;

  // Guardian (father) CNIC: required. All of this guardian's registrations share
  // one plan-variant budget (see GuardianBudgetService).
  @Transform(normalizeDigits)
  @Matches(/^\d{13}$/, { message: 'guardianCnic must be a 13-digit number' })
  guardianCnic: string;

  @IsString()
  @MaxLength(150)
  nomineeName: string;

  @IsEnum(NomineeRelationship)
  nomineeRelationship: NomineeRelationship;

  @Transform(normalizeDigits)
  @Matches(/^\d{13}$/, { message: 'nomineeCnic must be a 13-digit number' })
  nomineeCnic: string;

  @Transform(normalizeDigits)
  @Matches(/^(?:\+?92|0)?3\d{9}$/, {
    message: 'nomineeMobile must be a valid Pakistan mobile number',
  })
  nomineeMobile: string;

  @IsOptional()
  @IsEmail()
  nomineeEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  nomineeAddress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  nomineeCity?: string;

  @IsBoolean()
  consentEnrollment: boolean;

  @IsBoolean()
  consentIdentityVerification: boolean;

  @IsBoolean()
  consentTermsAccepted: boolean;

  @IsBoolean()
  consentDeclarationAccepted: boolean;
}
