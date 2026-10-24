import { IsInt, Min, IsOptional, IsBoolean } from 'class-validator';

export class UpdateRewardConfigDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  referrerReward?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  districtReward?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
