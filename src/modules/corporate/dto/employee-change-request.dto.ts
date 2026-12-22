import { IsOptional, IsString, MaxLength } from 'class-validator';
import { UpdateEmployeeDto } from './update-employee.dto';

/** An employee's change request: the details to change, plus an optional note for the admin. */
export class EmployeeChangeRequestDto extends UpdateEmployeeDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  holderNote?: string;
}
