import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Public user shape — never includes the password hash. Flat by convention. */
export class UserResponseDto {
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

  @ApiProperty({ description: 'False when the account is suspended: it may not sign in or resolve any permission.' })
  isActive: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description: 'When this account was last online, or null if never seen.',
  })
  lastActiveAt?: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
