import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { EntityNotFoundException } from '@core/exceptions';
import { IServiceListResponse, ServiceResponse } from '@core/helpers';
import {
  CreateIssueUseCase,
  GetIssuesUseCase,
  GetIssueUseCase,
  UpdateIssueUseCase,
  SetIssueStatusUseCase,
  DeleteIssueUseCase,
} from '@application/issues/use-cases';
import { CreateIssueDto } from '@application/issues/dtos/create-issue.dto';
import { UpdateIssueDto } from '@application/issues/dtos/update-issue.dto';
import { UpdateIssueStatusDto } from '@application/issues/dtos/update-issue-status.dto';
import { QueryIssueDto } from '@application/issues/dtos/query-issue.dto';
import { IssueResponseDto } from '@application/issues/dtos/issue.response.dto';
import { IssueMapper } from '@application/issues/mappers';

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

  @Get()
  // Part 2: kind-aware. Bugs and tasks share this route (`?kind=`), so for now a
  // caller must hold both read permissions; a later plan makes this route
  // kind-aware, at which point holding only one of the two must be enough to
  // read that kind. All five seeded roles hold both today, so this is a
  // no-op on today's verdict.
  @Requires(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG)
  @ApiOperation({ summary: 'List issues (filter by kind, team, assignee, status, backlog item…)' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: QueryIssueDto,
  ): Promise<IServiceListResponse<IssueResponseDto>> {
    const result = await this.getIssues.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      query,
    });
    const { data, total, page, limit } = result.getValue();
    return ServiceResponse.paginate(IssueMapper.toResponseDtoArray(data), total, page, limit);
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
      dto,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return IssueMapper.toResponseDto(result.getValue());
  }

  @Get(':id')
  // Part 2: kind-aware — same placeholder as the list route above.
  @Requires(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG)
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
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    // The one read that carries the parent, so a detail page can name it rather
    // than showing a sub-issue as if it were top-level.
    const { issue, parent } = result.getValue();
    return IssueMapper.toResponseDto(issue, parent);
  }

  @Patch(':id')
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
      dto,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return IssueMapper.toResponseDto(result.getValue());
  }

  @Patch(':id/status')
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
