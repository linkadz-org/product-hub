import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedOnly, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { EntityNotFoundException } from '@core/exceptions';
import { GetReactionsUseCase, ToggleReactionUseCase } from '@application/reactions/use-cases';
import { ToggleReactionDto } from '@application/reactions/dtos/toggle-reaction.dto';
import { GetReactionsQueryDto } from '@application/reactions/dtos/get-reactions.query.dto';
import { ReactionGroupResponseDto } from '@application/reactions/dtos/reaction-group.response.dto';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { readableIssueKinds } from '@application/issues/domain/issue-read-access';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';

@ApiTags('Reactions')
@ApiBearerAuth('JWT-auth')
@Controller('reactions')
export class ReactionsController {
  constructor(
    private readonly getReactions: GetReactionsUseCase,
    private readonly toggleReaction: ToggleReactionUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  private async readableKinds(auth: JwtPayload): Promise<IssueKind[]> {
    return readableIssueKinds(await this.permissions.permissionsFor(auth.tenantId, auth.userId));
  }

  // Tallies sit beside content the caller can read, and the route serves
  // three target types — only one of which (issues) is behind a split read
  // permission. So the route gate stays `@AuthenticatedOnly()` and the kind
  // check happens per target inside the use-case: an issue of an unreadable
  // kind tallies empty, exactly like one nobody has reacted to.
  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Reactions on an entity, tallied per emoji' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: GetReactionsQueryDto,
  ): Promise<ReactionGroupResponseDto[]> {
    const result = await this.getReactions.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      targetType: query.targetType,
      targetId: query.targetId,
      readableKinds: await this.readableKinds(auth),
    });
    return result.getValue();
  }

  @Post('toggle')
  @Requires(Permission.REACTION_WRITE)
  @ApiOperation({ summary: 'Toggle your reaction with one emoji on an entity' })
  async toggle(
    @AuthUser() auth: JwtPayload,
    @Body() dto: ToggleReactionDto,
  ): Promise<ReactionGroupResponseDto[]> {
    const result = await this.toggleReaction.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      userName: auth.name,
      targetType: dto.targetType,
      targetId: dto.targetId,
      emoji: dto.emoji,
      readableKinds: await this.readableKinds(auth),
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return result.getValue();
  }
}
