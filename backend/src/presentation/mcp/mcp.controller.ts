import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Public } from '@core/decorators';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { ValidationException } from '@core/exceptions';
import { MCP_CLIENT_HEADER, UNKNOWN_MCP_CLIENT } from '@application/mcp/domain/enums/mcp.enums';
import {
  McpAddBacklogItemCommentDto,
  McpAddCommentDto,
  McpCreateBacklogItemDto,
  McpCreateDocDto,
  McpCreateIssueDto,
  McpLinkIssuesDto,
  McpListBacklogItemsDto,
  McpUpdateBacklogItemCommentDto,
  McpUpdateBacklogItemDto,
  McpSearchIssuesDto,
  McpSetStatusDto,
  McpUpdateCommentDto,
  McpUpdateDocDto,
  McpUpdateIssueDto,
  McpUpdateMemberProfileDto,
  McpUploadFileDto,
  McpCreateUploadUrlDto,
} from '@application/mcp/dtos/mcp.dtos';
import {
  McpBugStatsDto,
  McpCycleBurndownDto,
  McpListCyclesDto,
  McpTeamVelocityDto,
} from '@application/mcp/dtos/mcp-analytics.dtos';
import { CycleBurndownResponseDto } from '@application/cycles/dtos/cycle.dtos';
import {
  McpBacklogItemBriefDto,
  McpBacklogItemCommentResultDto,
  McpBacklogItemDetailDto,
  McpBacklogItemResponseDto,
  McpCommentDto,
  McpCommentResultDto,
  McpContextResponseDto,
  McpDeletedBacklogItemCommentDto,
  McpDeletedBacklogItemDto,
  McpDeletedCommentResponseDto,
  McpDeletedIssueResponseDto,
  McpDocResponseDto,
  McpIssueDetailResponseDto,
  McpIssueLinkDto,
  McpIssueResponseDto,
  McpIssueSearchResultDto,
  McpLinkResultDto,
  McpMemberDto,
  McpUnlinkResultDto,
  McpUpdatedDocResponseDto,
  McpUploadedFileDto,
  McpUploadUrlDto,
} from '@application/mcp/dtos/mcp.response.dto';
import {
  McpBugStatsResponseDto,
  McpCycleSummaryDto,
  McpVelocityResponseDto,
} from '@application/mcp/dtos/mcp-analytics.response.dto';
import {
  GetMcpContextUseCase,
  McpActor,
  McpAddBacklogItemCommentUseCase,
  McpAddCommentUseCase,
  McpCreateBacklogItemUseCase,
  McpCreateDocUseCase,
  McpCreateIssueUseCase,
  McpDeleteBacklogItemCommentUseCase,
  McpDeleteBacklogItemUseCase,
  McpDeleteCommentUseCase,
  McpDeleteIssueUseCase,
  McpGetBugStatsUseCase,
  McpGetCycleBurndownUseCase,
  McpGetIssueUseCase,
  McpGetTeamVelocityUseCase,
  McpLinkIssuesUseCase,
  McpListBacklogItemsUseCase,
  McpGetBacklogItemUseCase,
  McpUpdateBacklogItemUseCase,
  McpListBacklogItemCommentsUseCase,
  McpUpdateBacklogItemCommentUseCase,
  McpListCommentsUseCase,
  McpListCyclesUseCase,
  McpListLinksUseCase,
  McpSearchIssuesUseCase,
  McpSetStatusUseCase,
  McpUnlinkIssuesUseCase,
  McpUpdateCommentUseCase,
  McpUpdateDocUseCase,
  McpUpdateIssueUseCase,
  McpListMembersUseCase,
  McpUpdateMemberProfileUseCase,
  McpUploadFileUseCase,
  McpCreateUploadUrlUseCase,
} from '@application/mcp/use-cases';
import { ApiAuth, ApiKeyGuard } from '@presentation/api-keys/api-key.guard';
import { apiRootUrl } from '@presentation/storage/api-root-url';
import { requestBaseUrl } from './mcp-request-url';
import {
  assertMayDelete,
  assertMayRead,
  assertMayWrite,
  bugStatsReads,
  ISSUE_READS,
  ISSUE_READS_WITH_TEAM_NAME,
  ReadRequirement,
} from './mcp-scope';

type McpRequest = {
  apiAuth: ApiAuth;
  headers: Record<string, string | undefined>;
  protocol?: string;
  originalUrl?: string;
};

/**
 * The REST mirror is an equal write path to the MCP tools, so it enforces the
 * same two gates — the key's scope (a read-only key is refused here too, not
 * just over JSON-RPC) and the key OWNER's permission, the one the JWT-facing
 * route for the same thing declares with `@Requires`. Enforcing only scope
 * here would leave the escalation open on this surface after closing it on
 * the other.
 */
async function guardWrite(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<void> {
  const gate = await assertMayWrite(actor, permission, permissions);
  if (gate.isFailure) throw new ValidationException(gate.error as string);
}

/**
 * The read counterpart — the key OWNER must hold `mcp.read` **and** the
 * domain permission the JWT-facing route for the same data declares. No
 * scope gate: every scope tier may read.
 *
 * This surface needs it as much as the JSON-RPC one. Task 5b found the REST
 * mirror only by enumerating the routes rather than trusting a list of tools,
 * and the same applies here: each of the ten `@Get` handlers below mirrors a
 * read tool, so gating only the tools would leave the whole hole open one
 * `curl` away.
 *
 * `mcp.read` alone was never the right bar: it says a key may speak MCP, not
 * that its owner may read roadmaps. `GET /mcp/context` is the one read that
 * passes no domain permission here — it returns several independently-gated
 * blocks, and `GetMcpContextUseCase` drops each block the owner may not read
 * rather than refusing the whole call.
 */
async function guardRead(
  actor: McpActor,
  permissions: PermissionResolver,
  ...requires: ReadRequirement[]
): Promise<void> {
  const gate = await assertMayRead(actor, permissions, ...requires);
  if (gate.isFailure) throw new ValidationException(gate.error as string);
}

/** The delete counterpart — a destructive route needs the higher delete scope
 *  on top of the owner's permission. */
async function guardDelete(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
): Promise<void> {
  const gate = await assertMayDelete(actor, permission, permissions);
  if (gate.isFailure) throw new ValidationException(gate.error as string);
}

/**
 * The surface the MCP server calls — authenticated by `x-api-key`, not JWT, so
 * an assistant running on the user's machine can reach it without a browser
 * session. Writes go through the app's own use-cases and are attributed to the
 * key's owner; every create is also recorded in the MCP history (`GET
 * /mcp/events`) so the workspace can see what a robot added.
 *
 * References accept names, not just ids ("QC", "Next"), because that is what the
 * assistant has to work with. An unresolvable name is a 400 listing the valid
 * choices — never a quiet fallback that files the item somewhere else.
 */
@ApiTags('MCP')
@ApiSecurity('api-key')
@Public()
@UseGuards(ApiKeyGuard)
@Controller('mcp')
export class McpController {
  constructor(
    private readonly getContext: GetMcpContextUseCase,
    private readonly createIssue: McpCreateIssueUseCase,
    private readonly getIssue: McpGetIssueUseCase,
    private readonly updateIssue: McpUpdateIssueUseCase,
    private readonly setStatus: McpSetStatusUseCase,
    private readonly deleteIssue: McpDeleteIssueUseCase,
    private readonly listComments: McpListCommentsUseCase,
    private readonly addComment: McpAddCommentUseCase,
    private readonly updateComment: McpUpdateCommentUseCase,
    private readonly deleteComment: McpDeleteCommentUseCase,
    private readonly createBacklogItem: McpCreateBacklogItemUseCase,
    private readonly createDoc: McpCreateDocUseCase,
    private readonly updateDoc: McpUpdateDocUseCase,
    private readonly searchIssues: McpSearchIssuesUseCase,
    private readonly listBacklogItems: McpListBacklogItemsUseCase,
    private readonly linkIssues: McpLinkIssuesUseCase,
    private readonly listLinks: McpListLinksUseCase,
    private readonly unlinkIssues: McpUnlinkIssuesUseCase,
    private readonly listCycles: McpListCyclesUseCase,
    private readonly cycleBurndown: McpGetCycleBurndownUseCase,
    private readonly velocity: McpGetTeamVelocityUseCase,
    private readonly bugStats: McpGetBugStatsUseCase,
    private readonly uploadFile: McpUploadFileUseCase,
    private readonly createUploadUrl: McpCreateUploadUrlUseCase,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
    private readonly getBacklogItem: McpGetBacklogItemUseCase,
    private readonly updateBacklogItem: McpUpdateBacklogItemUseCase,
    private readonly deleteBacklogItem: McpDeleteBacklogItemUseCase,
    private readonly listBacklogItemComments: McpListBacklogItemCommentsUseCase,
    private readonly addBacklogItemComment: McpAddBacklogItemCommentUseCase,
    private readonly updateBacklogItemComment: McpUpdateBacklogItemCommentUseCase,
    private readonly deleteBacklogItemComment: McpDeleteBacklogItemCommentUseCase,
    private readonly listMembers: McpListMembersUseCase,
    private readonly updateMemberProfile: McpUpdateMemberProfileUseCase,
  ) {}

  @Get('context')
  @ApiOperation({ summary: 'Teams, statuses, roadmaps and people this key can file into' })
  async context(@Req() req: McpRequest): Promise<McpContextResponseDto> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions);
    const result = await this.getContext.execute({ actor });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('members')
  @ApiOperation({ summary: 'Who covers what — read before dividing work (API key)' })
  async members(@Req() req: McpRequest): Promise<McpMemberDto[]> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, Permission.USER_READ);
    const result = await this.listMembers.execute({ actor });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('members/:person')
  // `user.read` opens the route; whether this person is theirs to edit is the
  // use-case's call — see `UpdateUserProfileUseCase`.
  @ApiOperation({ summary: 'Edit the areas / note on a member’s profile (API key)' })
  async editMember(
    @Req() req: McpRequest,
    @Param('person') person: string,
    @Body() dto: McpUpdateMemberProfileDto,
  ): Promise<McpMemberDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.USER_READ, this.permissions);
    const result = await this.updateMemberProfile.execute({ actor, dto: { ...dto, person } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('issues')
  @ApiOperation({ summary: 'Create a task or bug (API key)' })
  async create(
    @Req() req: McpRequest,
    @Body() dto: McpCreateIssueDto,
  ): Promise<McpIssueResponseDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.ISSUE_WRITE, this.permissions);
    const result = await this.createIssue.execute({ actor, dto });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('uploads')
  @ApiOperation({
    summary: 'Store a base64 file and get its URL — attach it with PATCH issues/:issue (API key)',
  })
  async upload(
    @Req() req: McpRequest,
    @Body() dto: McpUploadFileDto,
  ): Promise<McpUploadedFileDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.UPLOAD_CREATE, this.permissions);
    const result = await this.uploadFile.execute({ actor, dto, apiBase: apiRootUrl(req) });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('uploads/url')
  @ApiOperation({
    summary: 'Get a ticket URL to POST a file to — no base64, no auth header (API key)',
  })
  async uploadUrl(
    @Req() req: McpRequest,
    @Body() dto: McpCreateUploadUrlDto,
  ): Promise<McpUploadUrlDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.UPLOAD_CREATE, this.permissions);
    // `…/v1/mcp/uploads/url` minus this route's own tail — the ticket hangs off
    // the controller root, and deriving it beats hardcoding a host.
    const baseUrl = requestBaseUrl(req, '/v1/mcp/uploads/url').replace(/\/uploads\/url$/, '');
    const result = await this.createUploadUrl.execute({
      actor,
      dto,
      baseUrl,
      apiBase: apiRootUrl(req),
    });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('backlog-items')
  @ApiOperation({ summary: 'Add an item to a roadmap backlog (API key)' })
  async addBacklogItem(
    @Req() req: McpRequest,
    @Body() dto: McpCreateBacklogItemDto,
  ): Promise<McpBacklogItemResponseDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.ROADMAP_WRITE, this.permissions);
    const result = await this.createBacklogItem.execute({ actor, dto });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('backlog-items')
  @ApiOperation({ summary: 'Browse roadmap backlog items — ref, RICE, status (API key)' })
  async backlogItems(
    @Req() req: McpRequest,
    @Query() query: McpListBacklogItemsDto,
  ): Promise<McpBacklogItemBriefDto[]> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, Permission.ROADMAP_READ);
    const result = await this.listBacklogItems.execute({ actor, dto: query });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('backlog-items/:item')
  @ApiOperation({
    summary: 'Read one backlog item in full — description, every ticket and comment (API key)',
  })
  async backlogItem(
    @Req() req: McpRequest,
    @Param('item') item: string,
  ): Promise<McpBacklogItemDetailDto> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, Permission.ROADMAP_READ);
    const result = await this.getBacklogItem.execute({ actor, dto: { item } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('backlog-items/:item')
  @ApiOperation({ summary: 'Edit a backlog item — only the fields sent change (API key)' })
  async updateBacklogItemRoute(
    @Req() req: McpRequest,
    @Param('item') item: string,
    @Body() dto: McpUpdateBacklogItemDto,
  ): Promise<McpBacklogItemDetailDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.ROADMAP_WRITE, this.permissions);
    const result = await this.updateBacklogItem.execute({ actor, dto: { ...dto, item } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Delete('backlog-items/:item')
  @ApiOperation({ summary: 'Delete a backlog item — refused while tickets are filed under it (API key)' })
  async removeBacklogItem(
    @Req() req: McpRequest,
    @Param('item') item: string,
  ): Promise<McpDeletedBacklogItemDto> {
    const actor = actorOf(req);
    await guardDelete(actor, Permission.ROADMAP_WRITE, this.permissions);
    const result = await this.deleteBacklogItem.execute({ actor, dto: { item } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('backlog-items/:item/comments')
  @ApiOperation({ summary: 'List a backlog item’s comment thread (API key)' })
  async backlogItemComments(
    @Req() req: McpRequest,
    @Param('item') item: string,
  ): Promise<McpCommentDto[]> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, Permission.ROADMAP_READ);
    const result = await this.listBacklogItemComments.execute({ actor, dto: { item } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('backlog-items/:item/comments')
  @ApiOperation({ summary: 'Comment on a backlog item — mentions accept names (API key)' })
  async commentOnBacklogItem(
    @Req() req: McpRequest,
    @Param('item') item: string,
    @Body() dto: McpAddBacklogItemCommentDto,
  ): Promise<McpBacklogItemCommentResultDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.COMMENT_WRITE, this.permissions);
    const result = await this.addBacklogItemComment.execute({ actor, dto: { ...dto, item } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('backlog-items/:item/comments/:comment')
  @ApiOperation({ summary: 'Edit a backlog item comment — author or admin/product only (API key)' })
  async editBacklogItemComment(
    @Req() req: McpRequest,
    @Param('item') item: string,
    @Param('comment') comment: string,
    @Body() dto: McpUpdateBacklogItemCommentDto,
  ): Promise<McpBacklogItemCommentResultDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.COMMENT_WRITE, this.permissions);
    const result = await this.updateBacklogItemComment.execute({
      actor,
      dto: { ...dto, item, comment },
    });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Delete('backlog-items/:item/comments/:comment')
  @ApiOperation({ summary: 'Delete a backlog item comment — author or admin/product only (API key)' })
  async removeBacklogItemComment(
    @Req() req: McpRequest,
    @Param('item') item: string,
    @Param('comment') comment: string,
  ): Promise<McpDeletedBacklogItemCommentDto> {
    const actor = actorOf(req);
    await guardDelete(actor, Permission.COMMENT_WRITE, this.permissions);
    const result = await this.deleteBacklogItemComment.execute({ actor, dto: { item, comment } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('cycles')
  @ApiOperation({ summary: 'A team’s sprints — dates, status, goal, rollups (API key)' })
  async cycles(
    @Req() req: McpRequest,
    @Query() query: McpListCyclesDto,
  ): Promise<McpCycleSummaryDto[]> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, Permission.CYCLE_READ, Permission.TEAM_READ);
    const result = await this.listCycles.execute({ actor, dto: query });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('cycles/:cycle/burndown')
  @ApiOperation({ summary: 'One sprint’s burn-up series and breakdowns (API key)' })
  async cycleBurndownRoute(
    @Req() req: McpRequest,
    @Param('cycle') cycle: string,
    @Query('team') team: string,
  ): Promise<CycleBurndownResponseDto> {
    const actor = actorOf(req);
    // `team.read` too: the sprint is found by resolving a TEAM NAME, so an
    // unresolvable one is answered with the list of every team. Without this
    // the failure message alone hands over the directory.
    await guardRead(actor, this.permissions, Permission.CYCLE_READ, Permission.TEAM_READ);
    const result = await this.cycleBurndown.execute({ actor, dto: { team, cycle } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('velocity')
  @ApiOperation({ summary: 'A team’s velocity across recent completed sprints (API key)' })
  async velocityRoute(
    @Req() req: McpRequest,
    @Query() query: McpTeamVelocityDto,
  ): Promise<McpVelocityResponseDto> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, Permission.CYCLE_READ, Permission.TEAM_READ);
    const result = await this.velocity.execute({ actor, dto: query });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('bug-stats')
  @ApiOperation({ summary: 'Bug distribution by dimension, plus opened/closed flow (API key)' })
  async bugStatsRoute(
    @Req() req: McpRequest,
    @Query() query: McpBugStatsDto,
  ): Promise<McpBugStatsResponseDto> {
    // `McpBugStatsDto.groupBy` normalizes a lone `?groupBy=status` into an array
    // via `@Transform` before `@IsArray()` runs, so `query.groupBy` is already an
    // array (or undefined) here — no further normalization needed.
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, ...bugStatsReads(query.groupBy, query.team));
    const result = await this.bugStats.execute({ actor, dto: query });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('docs')
  @ApiOperation({ summary: 'Write a doc, body included (API key)' })
  async addDoc(@Req() req: McpRequest, @Body() dto: McpCreateDocDto): Promise<McpDocResponseDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.DOC_WRITE, this.permissions);
    const result = await this.createDoc.execute({ actor, dto });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('docs/:doc')
  @ApiOperation({ summary: 'Edit a doc — title/tags, a page body, or append a page (API key)' })
  async editDoc(
    @Req() req: McpRequest,
    @Param('doc') doc: string,
    @Body() dto: McpUpdateDocDto,
  ): Promise<McpUpdatedDocResponseDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.DOC_WRITE, this.permissions);
    const result = await this.updateDoc.execute({ actor, dto: { ...dto, doc } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('issues')
  @ApiOperation({ summary: 'Search issues, one page at a time — with the total and page count' })
  async search(
    @Req() req: McpRequest,
    @Query() query: McpSearchIssuesDto,
  ): Promise<McpIssueSearchResultDto> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, ...ISSUE_READS_WITH_TEAM_NAME);
    const result = await this.searchIssues.execute({ actor, dto: query });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('issues/:issue')
  @ApiOperation({ summary: 'Read one issue in full, with its subtasks (API key)' })
  async getOne(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
  ): Promise<McpIssueDetailResponseDto> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, ...ISSUE_READS_WITH_TEAM_NAME);
    const result = await this.getIssue.execute({ actor, dto: { issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('issues/:issue')
  @ApiOperation({ summary: 'Update a task or bug — labels/assignee replace the set (API key)' })
  async update(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
    @Body() dto: McpUpdateIssueDto,
  ): Promise<McpIssueResponseDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.ISSUE_WRITE, this.permissions);
    const result = await this.updateIssue.execute({ actor, dto: { ...dto, issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('issues/:issue/status')
  @ApiOperation({ summary: 'Move an issue to another status column (API key)' })
  async changeStatus(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
    @Body() dto: McpSetStatusDto,
  ): Promise<McpIssueResponseDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.ISSUE_WRITE, this.permissions);
    const result = await this.setStatus.execute({ actor, dto: { ...dto, issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Delete('issues/:issue')
  @ApiOperation({ summary: 'Delete an issue — refused while it has subtasks (API key)' })
  async remove(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
  ): Promise<McpDeletedIssueResponseDto> {
    const actor = actorOf(req);
    await guardDelete(actor, Permission.ISSUE_DELETE, this.permissions);
    const result = await this.deleteIssue.execute({ actor, dto: { issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('issues/:issue/comments')
  @ApiOperation({ summary: 'List an issue’s comment thread (API key)' })
  async comments(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
  ): Promise<McpCommentDto[]> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, ISSUE_READS);
    const result = await this.listComments.execute({ actor, dto: { issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('issues/:issue/comments')
  @ApiOperation({ summary: 'Comment on an issue — mentions accept names (API key)' })
  async comment(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
    @Body() dto: McpAddCommentDto,
  ): Promise<McpCommentResultDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.COMMENT_WRITE, this.permissions);
    const result = await this.addComment.execute({ actor, dto: { ...dto, issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Patch('issues/:issue/comments/:comment')
  @ApiOperation({ summary: 'Edit a comment — author or admin/product only (API key)' })
  async editComment(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
    @Param('comment') comment: string,
    @Body() dto: McpUpdateCommentDto,
  ): Promise<McpCommentResultDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.COMMENT_WRITE, this.permissions);
    const result = await this.updateComment.execute({ actor, dto: { ...dto, issue, comment } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Delete('issues/:issue/comments/:comment')
  @ApiOperation({ summary: 'Delete a comment — author or admin/product only (API key)' })
  async removeComment(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
    @Param('comment') comment: string,
  ): Promise<McpDeletedCommentResponseDto> {
    const actor = actorOf(req);
    await guardDelete(actor, Permission.COMMENT_WRITE, this.permissions);
    const result = await this.deleteComment.execute({ actor, dto: { issue, comment } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Get('issues/:issue/links')
  @ApiOperation({ summary: 'List an issue’s relations — each with its link id (API key)' })
  async links(
    @Req() req: McpRequest,
    @Param('issue') issue: string,
  ): Promise<McpIssueLinkDto[]> {
    const actor = actorOf(req);
    await guardRead(actor, this.permissions, ISSUE_READS);
    const result = await this.listLinks.execute({ actor, dto: { issue } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Post('links')
  @ApiOperation({ summary: 'Link two issues with a typed relation (API key)' })
  async link(@Req() req: McpRequest, @Body() dto: McpLinkIssuesDto): Promise<McpLinkResultDto> {
    const actor = actorOf(req);
    await guardWrite(actor, Permission.ISSUELINK_WRITE, this.permissions);
    const result = await this.linkIssues.execute({ actor, dto });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }

  @Delete('links/:link')
  // Destructive: a relation is removed outright, and neither the activity
  // log nor the MCP event names the two issues it joined — so it needs the
  // same delete-scope key as `DELETE /mcp/issues/:issue`, not merely a write
  // one. The *permission* stays `issuelink.write`, matching
  // `DELETE /v1/issue-links/:id`; only the key's self-chosen scope tier is
  // raised, and a `read-write` key was minted by someone who asked for no
  // deletes.
  @ApiOperation({ summary: 'Remove a relation by link id — needs delete access (API key)' })
  async unlink(
    @Req() req: McpRequest,
    @Param('link') link: string,
  ): Promise<McpUnlinkResultDto> {
    const actor = actorOf(req);
    await guardDelete(actor, Permission.ISSUELINK_WRITE, this.permissions);
    const result = await this.unlinkIssues.execute({ actor, dto: { link } });
    if (result.isFailure) throw new ValidationException(result.error as string);
    return result.getValue();
  }
}

/** The key, plus whichever client the MCP server says it is speaking for. */
function actorOf(req: McpRequest): McpActor {
  const { tenantId, name, keyId, userId, scope } = req.apiAuth;
  return {
    tenantId,
    keyId,
    keyName: name,
    userId,
    scope,
    clientName: req.headers[MCP_CLIENT_HEADER]?.slice(0, 80) || UNKNOWN_MCP_CLIENT,
  };
}
