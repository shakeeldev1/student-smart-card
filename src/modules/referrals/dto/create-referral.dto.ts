import { IsEmail, IsPhoneNumber, IsNotEmpty, IsOptional, IsEnum } from 'class-validator';
import { RefereeType } from '../enums/referee-type.enum';

export class CreateReferralDto {
  @IsEnum(RefereeType)
  refereeType: RefereeType;

  @IsOptional()
  @IsPhoneNumber('PK')
  refereePhone?: string;

  @IsOptional()
  @IsEmail()
  refereeEmail?: string;

  @IsOptional()
  @IsNotEmpty()
  refereeDistrict?: string;

  @IsOptional()
  @IsNotEmpty()
  refereeName?: string;
}
