import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateReturnDto {
  @Matches(/^[1-9][0-9]{0,19}$/)
  itemId!: string;

  @IsIn(['EXCHANGE', 'RETURN'])
  kind!: 'EXCHANGE' | 'RETURN';

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class UpdateReturnDto {
  @IsIn(['APPROVED', 'REJECTED', 'RECEIVED'])
  status!: 'APPROVED' | 'REJECTED' | 'RECEIVED';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
