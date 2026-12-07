import { ApiProperty } from '@nestjs/swagger';

/** Flat role shape — no nested response interfaces. */
export class RoleResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'qa-lead' })
  key: string;

  @ApiProperty({ example: 'QA Lead' })
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: [String] })
  permissions: string[];

  @ApiProperty({ description: 'True for the five seeded roles' })
  isSystem: boolean;

  @ApiProperty()
  order: number;

  @ApiProperty({ description: 'How many users currently hold this role' })
  userCount: number;

  @ApiProperty({ description: 'False only for a system role — it can never be deleted' })
  isDeletable: boolean;
}
