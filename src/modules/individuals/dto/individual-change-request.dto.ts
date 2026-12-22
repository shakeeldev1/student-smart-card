import { IsOptional, IsString, MaxLength } from 'class-validator';
import { AdminUpdateIndividualDto } from './admin-update-individual.dto';

/** An individual's change request: the details to change, plus an optional note for the admin. */
export class IndividualChangeRequestDto extends AdminUpdateIndividualDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  holderNote?: string;
}
