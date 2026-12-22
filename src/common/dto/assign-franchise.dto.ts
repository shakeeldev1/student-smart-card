import { IsUUID, ValidateIf } from 'class-validator';

/** Admin request to link a school, company or individual to a franchise, or clear the link with null. */
export class AssignFranchiseDto {
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  franchiseId: string | null;
}
