import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MinLength } from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'Jane Tester' })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiProperty({ example: 'jane@acme.co' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'secret123', minLength: 6 })
  @IsString()
  @MinLength(6)
  password: string;

  // Not `@IsEnum(Role)` — roles are tenant-scoped data now (admin-editable),
  // not a fixed five-value enum, so validity can only be checked against the
  // tenant's roles collection (see CreateUserUseCase). This only checks the
  // key *shape*, matching RoleEntity's KEY_RE.
  @ApiPropertyOptional({ description: 'Role key; must exist in this tenant.', default: 'tester' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{1,31}$/, { message: 'ROLE_KEY_INVALID' })
  role?: string;
}
