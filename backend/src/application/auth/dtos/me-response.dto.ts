import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Response for `GET /auth/me`. Flat by convention — no nested response
 * interfaces — so it repeats `UserResponseDto`'s fields rather than nesting
 * `{ user: UserResponseDto }`.
 *
 * `permissions` is the caller's permission set as resolved right now by
 * `PermissionResolver` (database-sourced, 30s cache, fail-closed) — never
 * read from the JWT, which lives 7 days with no refresh path and would delay
 * an admin's role edit by up to a week.
 */
export class MeResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  tenantId: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  name: string;

  // Tenant-scoped role key — not the fixed `Role` enum. See CreateUserDto.
  @ApiProperty({ description: 'Role key' })
  role: string;

  @ApiPropertyOptional({ nullable: true, description: 'Avatar image URL, or null for the initials fallback.' })
  avatarUrl?: string | null;

  @ApiProperty({ type: [String], description: 'Areas this person covers; empty when none set.' })
  expertise: string[];

  @ApiProperty({ description: 'Note on their strengths; empty when none set.' })
  profileNote: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'When this account was last online, or null if never seen.',
  })
  lastActiveAt?: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiProperty({
    type: [String],
    description:
      "The caller's permission set, resolved from the database right now — " +
      'never the token. Empty when the role fails to resolve (fail-closed).',
  })
  permissions: string[];

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The display name of the caller's role. Null when the role key no longer " +
      'exists in the tenant — the account then holds no permissions at all.',
  })
  roleName: string | null;
}
