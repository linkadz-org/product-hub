import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, Requires, RequiresAny } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { EntityNotFoundException } from '@core/exceptions';
import {
  CreateIssueLinkUseCase,
  DeleteIssueLinkUseCase,
  GetIssueLinksUseCase,
} from '@application/issue-links/use-cases';
import { CreateIssueLinkDto } from '@application/issue-links/dtos/create-issue-link.dto';
import { GetIssueLinksQueryDto } from '@application/issue-links/dtos/get-issue-links.query.dto';
import { IssueLinkResponseDto } from '@application/issue-links/dtos/issue-link.response.dto';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { readableIssueKinds } from '@application/issues/domain/issue-read-access';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';

@ApiTags('Issue links')
@ApiBearerAuth('JWT-auth')
@Controller('issue-links')
export class IssueLinksController {
  constructor(
    private readonly getLinks: GetIssueLinksUseCase,
    private readonly createLink: CreateIssueLinkUseCase,
    private readonly deleteLink: DeleteIssueLinkUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  /** The kinds this caller may read — both ends of every link are filtered
   *  through it. */
  private async readableKinds(auth: JwtPayload): Promise<IssueKind[]> {
    return readableIssueKinds(await this.permissions.permissionsFor(auth.tenantId, auth.userId));
  }

  @Get()
  // Kind-aware: a relation list names the issues on the other end, so holding
  // either read admits the caller and the use-case then refuses an issue of
  // an unreadable kind (404, never 403) and drops far ends they may not read.
  @RequiresAny(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG)
  @ApiOperation({ summary: "An issue's relationships, resolved to the linked issue" })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: GetIssueLinksQueryDto,
  ): Promise<IssueLinkResponseDto[]> {
    const result = await this.getLinks.execute({
      tenantId: auth.tenantId,
      issueId: query.issueId,
      readableKinds: await this.readableKinds(auth),
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return result.getValue();
  }

  @Post()
  @Requires(Permission.ISSUELINK_WRITE)
  @ApiOperation({ summary: "Link two issues (task↔bug allowed); returns the source issue's relations" })
  async create(
    @AuthUser() auth: JwtPayload,
    @Body() dto: CreateIssueLinkDto,
  ): Promise<IssueLinkResponseDto[]> {
    const result = await this.createLink.execute({
      tenantId: auth.tenantId,
      createdBy: auth.userId,
      issueType: dto.issueType,
      sourceId: dto.sourceId,
      targetId: dto.targetId,
      relationType: dto.relationType,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    const list = await this.getLinks.execute({
      tenantId: auth.tenantId,
      issueId: dto.sourceId,
      readableKinds: await this.readableKinds(auth),
    });
    if (list.isFailure) throw new EntityNotFoundException(list.error as string);
    return list.getValue();
  }

  @Delete(':id')
  @HttpCode(204)
  @Requires(Permission.ISSUELINK_WRITE)
  @ApiOperation({ summary: 'Remove a relationship' })
  async remove(@AuthUser() auth: JwtPayload, @Param('id') id: string): Promise<void> {
    const result = await this.deleteLink.execute({ tenantId: auth.tenantId, id });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
  }
}
