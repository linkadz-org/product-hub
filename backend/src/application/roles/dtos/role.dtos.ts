import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * Validation here is deliberately shallow (types and lengths only). The two
 * rules that actually decide whether a role is well-formed — the key regex
 * and "every permission must be a known `Permission`" — live on `RoleEntity`
 * (Task 2), and the use-cases in `role.use-cases.ts` translate its rejection
 * into `ROLE_KEY_INVALID` / `UNKNOWN_PERMISSION`. Duplicating those rules
 * here would let the DTO and the entity drift.
 */
export class CreateRoleDto {
  @ApiProperty({ example: 'qa-lead', description: 'Stable slug; never changes once assigned' })
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  key: string;

  @ApiProperty({ example: 'QA Lead' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @ApiPropertyOptional({ example: 'Owns test planning and release sign-off.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiPropertyOptional({ type: [String], description: 'Permission keys this role grants' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissions?: string[];
}

export class UpdateRoleDto {
  @ApiPropertyOptional({ example: 'QA Lead' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({ example: 'Owns test planning and release sign-off.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiPropertyOptional({ type: [String], description: 'The full permission list this role grants' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissions?: string[];
}

export class DeleteRoleDto {
  @ApiPropertyOptional({
    description:
      'Required when the role has holders: every user on the deleted role moves to this one instead',
    example: 'tester',
  })
  @IsOptional()
  @IsString()
  replacementRoleKey?: string;
}
