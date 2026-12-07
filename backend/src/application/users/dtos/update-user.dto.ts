import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MinLength } from 'class-validator';

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'Jane T.' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  // See CreateUserDto — role keys are tenant-scoped data, validated against
  // the tenant's roles collection in UpdateUserUseCase, not a fixed enum.
  @ApiPropertyOptional({ description: 'Role key; must exist in this tenant.' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{1,31}$/, { message: 'ROLE_KEY_INVALID' })
  role?: string;
}
