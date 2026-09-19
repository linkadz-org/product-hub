import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '@module-shared/modules/pagination/pagination.dto';

export class QueryUserDto extends PaginationDto {
  // A plain string filter, not `@IsEnum(Role)` — role keys are tenant-scoped
  // data (see CreateUserDto), and filtering by an unknown key should just
  // return an empty page, not fail validation.
  @ApiPropertyOptional({ description: 'Filter by role key' })
  @IsOptional()
  @IsString()
  role?: string;
}
