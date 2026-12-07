import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, Requires, RequiresAny } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException } from '@core/exceptions';
import { IServiceListResponse, ServiceResponse } from '@core/helpers';
import {
  CreateIssueUseCase,
  GetIssuesUseCase,
  GetIssueUseCase,
  UpdateIssueUseCase,
  SetIssueStatusUseCase,
  DeleteIssueUseCase,
  GetBugStabilityUseCase,
} from '@application/issues/use-cases';
import {
  BugStabilityResponseDto,
  QueryBugStabilityDto,
} from '@application/issues/dtos/bug-stability.dto';
import { CreateIssueDto } from '@application/issues/dtos/create-issue.dto';
import { UpdateIssueDto } from '@application/issues/dtos/update-issue.dto';
import { UpdateIssueStatusDto } from '@application/issues/dtos/update-issue-status.dto';
import { QueryIssueDto } from '@application/issues/dtos/query-issue.dto';
import { IssueResponseDto } from '@application/issues/dtos/issue.response.dto';
import { IssueMapper } from '@application/issues/mappers';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import {
  ISSUE_KIND_NOT_READABLE,
  ISSUE_KIND_NOT_READABLE_CODE,
  readableIssueKinds,
} from '@application/issues/domain/issue-read-access';

/**
 * The unified issues API — one endpoint for both tasks and bugs, told apart by
 * `kind`. Replaces the separate /tasks and /bugs controllers.
 */
@ApiTags('Issues')
@ApiBearerAuth('JWT-auth')
@Controller()
export class IssuesController {
  constructor(
    private readonly createIssue: CreateIssueUseCase,
    private readonly getIssues: GetIssuesUseCase,
    private readonly getIssue: GetIssueUseCase,
    private readonly updateIssue: UpdateIssueUseCase,
    private readonly setStatus: SetIssueStatusUseCase,
    private readonly deleteIssue: DeleteIssueUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open — a module that forgot to wire it
    // would hand every caller admin-shaped reach over personal issues.
    private readonly permissions: PermissionResolver,
    private readonly getStability: GetBugStabilityUseCase,
  ) {}

  /**
   * "May this caller reach a *personal* issue somebody else owns?" — the flag
   * every issue use-case calls `isAdmin`, kept under that name because that is
   * the parameter they take.
   *
   * Resolved from the database, never from `auth.role`: the JWT lives 7 days
   * with no refresh path, so reading the role string there would delay an
   * admin's permission edit by up to a week — and a tenant's custom role
   * would never match the literal key `admin` at all.
   */
  private canReachAnyPersonalIssue(auth: JwtPayload): Promise<boolean> {
    return this.permissions.can(auth.tenantId, auth.userId, Permission.ISSUE_PERSONAL_ANY);
  }

  /**
   * Which of the two kinds this caller may read. `@RequiresAny` has already
   * refused a caller holding neither, so this is never empty on these routes
   * — but it is resolved from the database either way, never assumed.
   */
  private async readableKinds(auth: JwtPayload): Promise<IssueKind[]> {
    return readableIssueKinds(await this.permissions.permissionsFor(auth.tenantId, auth.userId));
  }

  @Get()
  // Kind-aware: bugs and tasks share this route (`?kind=`), and the two are
  // separate permissions. Holding *either* admits the caller; the use-case
  // then narrows `query.kind` to the subset they may read, inside the Mongo
  // filter, so `total` never counts rows they cannot open.
  @RequiresAny(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG)
  @ApiOperation({ summary: 'List issues (filter by kind, team, assignee, status, backlog item…)' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: QueryIssueDto,
  ): Promise<IServiceListResponse<IssueResponseDto>> {
    const result = await this.getIssues.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      query,
      readableKinds: await this.readableKinds(auth),
    });
    const { data, total, page, limit, rollups } = result.getValue();
    return ServiceResponse.paginate(
      IssueMapper.toResponseDtoArray(data, rollups),
      total,
      page,
      limit,
    );
  }

  @Post()
  @Requires(Permission.ISSUE_WRITE)
  @ApiOperation({ summary: 'Create an issue (task or bug)' })
  async create(
    @AuthUser() auth: JwtPayload,
    @Body() dto: CreateIssueDto,
  ): Promise<IssueResponseDto> {
    const result = await this.createIssue.execute({
      tenantId: auth.tenantId,
      createdBy: auth.userId,
      createdByName: auth.name,
      // Creating a kind you cannot read files an issue you can never open
      // again — the write gate implies the read gate here too.
      readableKinds: await this.readableKinds(auth),
      dto,
    });
    if (result.isFailure) {
      if (result.error === ISSUE_KIND_NOT_READABLE) {
        throw new ForbiddenException({ message: ISSUE_KIND_NOT_READABLE, code: ISSUE_KIND_NOT_READABLE_CODE });
      }
      throw new EntityNotFoundException(result.error as string);
    }
    return IssueMapper.toResponseDto(result.getValue());
  }

  // Declared above `@Get(':id')` — Nest matches in declaration order, so a static
  // segment listed after the param route would be read as an issue id.
  @Get('stability')
  // Counts and opens bugs — bug data, so the bug read permission. A role that
  // may read only tasks would otherwise learn the bug picture through a chart.
  @Requires(Permission.ISSUE_READ_BUG)
  @ApiOperation({
    summary:
      'Bug stability: serious (critical + high) bugs opened per period, with the still-open ' +
      'count behind them — the read-out for "is the app settling down?"',
  })
  async stability(
    @AuthUser() auth: JwtPayload,
    @Query() query: QueryBugStabilityDto,
  ): Promise<BugStabilityResponseDto> {
    const result = await this.getStability.execute({ tenantId: auth.tenantId, query });
    return result.getValue();
  }

  @Get(':id')
  // Kind-aware, and deliberately a **404** when the loaded issue is of a kind
  // this caller may not read — not a 403, which would confirm the issue
  // exists. See `GetIssueUseCase`.
  @RequiresAny(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG)
  @ApiOperation({ summary: 'Get an issue' })
  async findOne(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
  ): Promise<IssueResponseDto> {
    const result = await this.getIssue.execute({
      id,
      tenantId: auth.tenantId,
      requesterId: auth.userId,
      isAdmin: await this.canReachAnyPersonalIssue(auth),
      readableKinds: await this.readableKinds(auth),
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    // The one read that carries the parent, so a detail page can name it rather
    // than showing a sub-issue as if it were top-level.
    const { issue, parent, rollup } = result.getValue();
    return IssueMapper.toResponseDto(issue, parent, rollup);
  }

  @Patch(':id')
  // `issue.write` is one permission over two readable kinds, and this handler
  // answers with the whole `IssueResponseDto`. **A write gate on a split-read
  // domain implies the corresponding read gate** — otherwise an empty-body
  // PATCH (every `UpdateIssueDto` field is optional) is a full *read* of any
  // bug for a role holding `issue.write` without `issue.read.bug`. So the
  // same `readableKinds` the read routes narrow by goes in here, and the
  // refusal is the same 404.
  @Requires(Permission.ISSUE_WRITE)
  @ApiOperation({ summary: 'Update an issue' })
  async update(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateIssueDto,
  ): Promise<IssueResponseDto> {
    const result = await this.updateIssue.execute({
      id,
      tenantId: auth.tenantId,
      requesterId: auth.userId,
      requesterName: auth.name,
      isAdmin: await this.canReachAnyPersonalIssue(auth),
      readableKinds: await this.readableKinds(auth),
      dto,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return IssueMapper.toResponseDto(result.getValue());
  }

  @Patch(':id/status')
  // Same rule as `PATCH :id` above: the write gate implies the read gate.
  @Requires(Permission.ISSUE_WRITE)
  @ApiOperation({ summary: 'Move an issue to another status column' })
  async changeStatus(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateIssueStatusDto,
  ): Promise<IssueResponseDto> {
    const result = await this.setStatus.execute({
      id,
      tenantId: auth.tenantId,
      requesterId: auth.userId,
      requesterName: auth.name,
      isAdmin: await this.canReachAnyPersonalIssue(auth),
      readableKinds: await this.readableKinds(auth),
      status: dto.status,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return IssueMapper.toResponseDto(result.getValue());
  }

  @Delete(':id')
  @Requires(Permission.ISSUE_DELETE)
  @ApiOperation({ summary: 'Delete an issue (deleting a bug needs issue.delete.bug)' })
  async remove(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    const result = await this.deleteIssue.execute({
      id,
      tenantId: auth.tenantId,
      requesterId: auth.userId,
      requesterName: auth.name,
      isAdmin: await this.canReachAnyPersonalIssue(auth),
      readableKinds: await this.readableKinds(auth),
      // Deleting a bug is its own permission: `issue.delete` alone covers
      // tasks and is seeded to tester and developer too, so it cannot express
      // this. Tasks stay deletable by the broader board-write roles (their
      // owner-or-personal check is enforced in the use-case).
      canDeleteBug: await this.permissions.can(
        auth.tenantId,
        auth.userId,
        Permission.ISSUE_DELETE_BUG,
      ),
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return { ok: true };
  }
}
