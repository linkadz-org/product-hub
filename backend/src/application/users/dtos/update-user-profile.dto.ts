import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

export const MAX_EXPERTISE = 20;
export const MAX_EXPERTISE_LENGTH = 60;
export const MAX_PROFILE_NOTE_LENGTH = 1000;

/**
 * What somebody is good at — read when work is being divided up. Both fields
 * are optional so one can be changed without resending the other.
 */
export class UpdateUserProfileDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['Ad groups', 'Creatives'],
    description: 'Areas this person covers. REPLACES the whole list; [] clears it.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_EXPERTISE)
  @IsString({ each: true })
  @MaxLength(MAX_EXPERTISE_LENGTH, { each: true })
  expertise?: string[];

  @ApiPropertyOptional({
    description: 'Free-text note on their strengths. An empty string clears it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PROFILE_NOTE_LENGTH)
  profileNote?: string;
}
