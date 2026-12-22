import { IsOptional, IsString, MaxLength } from 'class-validator';
import { UpdateStudentDto } from './update-student.dto';

/** A student's change request: the details to change, plus an optional note for the admin. */
export class StudentChangeRequestDto extends UpdateStudentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  holderNote?: string;
}
