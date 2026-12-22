import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Admin decision note. Required in practice for a rejection, shown to the holder. */
export class ReviewChangeRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
