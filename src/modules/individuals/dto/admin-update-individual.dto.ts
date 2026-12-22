import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeDigits } from '../../../common/transforms/normalize-digits.transform';
import { BloodGroup, BLOOD_GROUP_VALUES } from '../../students/enums/blood-group.enum';
import { Gender } from '../../students/enums/gender.enum';
import { NomineeRelationship } from '../enums/nominee-relationship.enum';

/**
 * Admin correction of an individual's details and photo. Plan variant, guardian
 * CNIC and consent flags are deliberately not editable here: they drive the
 * guardian coverage budget and the plan flow, which keep their own rules.
 */
export class AdminUpdateIndividualDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  fullName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  fatherName?: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @IsOptional()
  @IsIn(BLOOD_GROUP_VALUES)
  bloodGroup?: BloodGroup;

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

  @IsOptional()
  @IsString()
  @MaxLength(150)
  nomineeName?: string;

  @IsOptional()
  @IsEnum(NomineeRelationship)
  nomineeRelationship?: NomineeRelationship;

  @IsOptional()
  @Transform(normalizeDigits)
  @Matches(/^\d{13}$/, { message: 'nomineeCnic must be a 13-digit number' })
  nomineeCnic?: string;

  @IsOptional()
  @Transform(normalizeDigits)
  @Matches(/^(?:\+?92|0)?3\d{9}$/, {
    message: 'nomineeMobile must be a valid Pakistan mobile number',
  })
  nomineeMobile?: string;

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
}
