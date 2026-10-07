import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetUserActiveDto {
  @ApiProperty({
    description:
      'False suspends the account: it resolves no permissions and every gated route refuses it, ' +
      'while everything it authored stays intact and attributed. True reactivates it.',
  })
  @IsBoolean()
  active: boolean;
}
