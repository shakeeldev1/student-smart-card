import { IsUUID, IsNotEmpty, IsOptional, IsInt, Min, IsEnum } from 'class-validator';

export class ManualLinkReferralDto {
  @IsUUID()
  referralId: string;

  @IsUUID()
  refereeId: string;

  @IsNotEmpty()
  reason: string;
}

export class ManualConfirmReferralDto {
  @IsUUID()
  referralId: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  overrideReferrerReward?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  overrideDistrictReward?: number;

  @IsNotEmpty()
  reason: string;
}

export class AdjustReferralRewardDto {
  @IsUUID()
  referralId: string;

  @IsEnum(['referrer', 'district'])
  rewardType: string;

  @IsInt()
  @Min(0)
  newAmount: number;

  @IsNotEmpty()
  reason: string;
}

export class SearchReferralsDto {
  @IsOptional()
  @IsNotEmpty()
  district?: string;

  @IsOptional()
  @IsNotEmpty()
  referrerType?: string;

  @IsOptional()
  @IsNotEmpty()
  status?: string;

  @IsOptional()
  @IsNotEmpty()
  refereeEmail?: string;

  @IsOptional()
  skip?: number = 0;

  @IsOptional()
  take?: number = 20;
}
