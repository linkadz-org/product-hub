import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { AuditActor } from '@application/audit-log/domain/enums/audit.enums';
import { Result } from '@shared/logic/result';
import { PaginationDto } from '@module-shared/modules/pagination/pagination.dto';
import { CreateIssueUseCase } from '@application/issues/use-cases/create-issue.use-case';
import { GetIssuesUseCase } from '@application/issues/use-cases/get-issues.use-case';
import { GetIssueUseCase } from '@application/issues/use-cases/get-issue.use-case';
import {
  ALL_ISSUE_KINDS,
  mayReadIssueOfKind,
  readableIssueKinds,
} from '@application/issues/domain/issue-read-access';
import { UpdateIssueUseCase } from '@application/issues/use-cases/update-issue.use-case';
import { SetIssueStatusUseCase } from '@application/issues/use-cases/set-issue-status.use-case';
import { DeleteIssueUseCase } from '@application/issues/use-cases/delete-issue.use-case';
import { CreateIssueDto } from '@application/issues/dtos/create-issue.dto';
import { UpdateIssueDto } from '@application/issues/dtos/update-issue.dto';
import { QueryIssueDto } from '@application/issues/dtos/query-issue.dto';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { IIssueRepository } from '@application/issues/repositories/issue.repository';
import { GetTeamsUseCase } from '@application/teams/use-cases/team.use-cases';
import { TeamEntity } from '@application/teams/domain/entities/team.entity';
import {
  AddRoadmapItemUseCase,
  GetRoadmapsUseCase,
  ReplaceRoadmapItemsUseCase,
} from '@application/roadmaps/use-cases/roadmap.use-cases';
import { RoadmapEntity } from '@application/roadmaps/domain/entities/roadmap.entity';
import {
  findRoadmapItem,
  riceScore,
  type RoadmapAssignee,
  type RoadmapItemData,
} from '@application/roadmaps/domain/types/roadmap-item.type';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { QueryUserDto } from '@application/users/dtos/query-user.dto';
import {
  CreateDocUseCase,
  GetDocUseCase,
  UpdateDocUseCase,
} from '@application/docs/use-cases/doc.use-cases';
import {
  CreateDocPageUseCase,
  UpdateDocPageUseCase,
} from '@application/docs/use-cases/doc-page.use-cases';
import {
  CreateDocDto,
  CreateDocPageDto,
  UpdateDocDto,
  UpdateDocPageDto,
} from '@application/docs/dtos/doc.dtos';
import {
  CreateIssueCommentUseCase,
  DeleteIssueCommentUseCase,
  GetIssueCommentsUseCase,
  UpdateIssueCommentUseCase,
} from '@application/activity/use-cases/issue-comment.use-cases';
import {
  CreateRoadmapItemCommentUseCase,
  DeleteRoadmapItemCommentUseCase,
  GetRoadmapItemCommentsUseCase,
  UpdateRoadmapItemCommentUseCase,
} from '@application/activity/use-cases/roadmap-item-comment.use-cases';
import { CommentEntity } from '@application/activity/domain/entities/comment.entity';
import { CreateIssueLinkUseCase } from '@application/issue-links/use-cases/create-issue-link.use-case';
import { GetIssueLinksUseCase } from '@application/issue-links/use-cases/get-issue-links.use-case';
import { DeleteIssueLinkUseCase } from '@application/issue-links/use-cases/delete-issue-link.use-case';
import { IssueKind as LinkIssueKind } from '@application/issue-links/domain/relation-type.enum';
import { readableText } from '@module-shared/utils/plain-text.util';
import { McpEventEntity } from '../domain/entities/mcp-event.entity';
import { McpEntity, McpTool } from '../domain/enums/mcp.enums';
import {
  appendImages,
  descriptionToHtml,
  docBodyToHtml,
  firstImageUrl,
  stripEchoedTitle,
} from '../domain/mcp-doc-body';
import {
  backlogItemLink,
  columnsOf,
  didYouMean,
  docPageLink,
  issueLink,
  hierarchyRole,
  resolveIssueRef,
  resolveLabel,
  resolveMentions,
  resolvePerson,
  resolvePhase,
  resolveRelationType,
  resolveRoadmap,
  resolveStatus,
  resolveTeam,
  teamChoices,
  unknownPerson,
  RELATION_TYPE_CHOICES,
} from '../domain/mcp-resolve';
import {
  McpAddBacklogItemCommentDto,
  McpAddCommentDto,
  McpCreateBacklogItemDto,
  McpCreateDocDto,
  McpCreateIssueDto,
  McpDeleteBacklogItemCommentDto,
  McpDeleteBacklogItemDto,
  McpDeleteCommentDto,
  McpDeleteIssueDto,
  McpGetBacklogItemDto,
  McpGetIssueDto,
  McpLinkIssuesDto,
  McpListBacklogItemCommentsDto,
  McpListBacklogItemsDto,
  McpListCommentsDto,
  McpListLinksDto,
  McpSearchIssuesDto,
  McpSetStatusDto,
  McpUnlinkIssuesDto,
  McpUpdateBacklogItemCommentDto,
  McpUpdateBacklogItemDto,
  McpUpdateCommentDto,
  McpUpdateDocDto,
  McpUpdateIssueDto,
} from '../dtos/mcp.dtos';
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
  McpUnlinkResultDto,
  McpUpdatedDocResponseDto,
} from '../dtos/mcp.response.dto';
import {
  IMcpEventRepository,
  McpEventPaginationResponse,
} from '../repositories/mcp-event.repository';

/** Who is calling: the API key, and the person it belongs to. */
export interface McpActor {
  tenantId: string;
  keyId: string;
  keyName: string;
  userId: string;
  /** The key's ceiling on write/delete — what the write-gate helpers check.
   *  (The owner's *role* — for per-issue ownership — is resolved fresh from the DB
   *  by each write-wrapper via `actorRoleOf`, not carried on the actor.) */
  scope: ApiKeyScope;
  /** Reported by the MCP server via `x-mcp-client`. */
  clientName: string;
}

/**
 * The reach a write-wrapper acts with, resolved from the key OWNER. A key
 * "acts as" the person who created it, so its reach over an issue is theirs:
 * `isAdmin` gates personal-issue access, `canDeleteBug` gates bug deletes —
 * the exact formula `issues.controller.ts` applies to a JWT caller, and the
 * field names match the parameters those shared use-cases take.
 *
 * Both are now resolved from the **database** through `PermissionResolver`
 * rather than compared against the literal role keys `admin`/`product`. That
 * is the whole point: a tenant's custom role holding `issue.personal.any`
 * used to fall through both comparisons to least privilege, and an owner
 * whose role was revoked kept its old reach for as long as the key lived.
 */
interface ActorRole {
  isAdmin: boolean;
  canDeleteBug: boolean;
}

/**
 * Resolves the key owner's current reach.
 *
 * Note the deliberate behaviour change from the old `?? Role.TESTER`: a key
 * whose owner has been deleted now acts with the **empty** permission set,
 * not tester's. `PermissionResolver` fails closed on a missing user or an
 * unknown role key, which is the right answer for an orphaned credential.
 */
const actorRoleOf = async (
  permissions: PermissionResolver,
  actor: McpActor,
): Promise<ActorRole> => {
  const perms = await permissions.permissionsFor(actor.tenantId, actor.userId);
  return {
    isAdmin: perms.has(Permission.ISSUE_PERSONAL_ANY),
    canDeleteBug: perms.has(Permission.ISSUE_DELETE_BUG),
  };
};

/**
 * Which issue kinds the key owner may actually read — the MCP counterpart of
 * the private `readableKinds(auth)` in `issues.controller.ts`.
 *
 * Task 12 made the shared read use-cases kind-aware, and MCP passed
 * `ALL_ISSUE_KINDS` at every call site because MCP was then gated on
 * `mcp.read` alone. Task 11b gives each MCP read the domain permission its
 * HTTP twin declares, and for an issue read that is
 * `@RequiresAny(issue.read.task, issue.read.bug)` — so the rows narrow the
 * same way too, or a key whose owner may read only bugs would still see
 * every task over MCP.
 *
 * Resolved per call from the database, never captured on the actor, for the
 * same reason `actorRoleOf` is.
 */
const actorReadableKinds = async (
  permissions: PermissionResolver,
  actor: McpActor,
): Promise<IssueKind[]> =>
  readableIssueKinds(await permissions.permissionsFor(actor.tenantId, actor.userId));

/**
 * The `actorName` an MCP write records: the key OWNER's name, falling back to
 * the key's own name when the owner is gone.
 *
 * One convention for every MCP write, deliberately. A key that creates an issue
 * and then closes it must read as ONE actor — recording `keyName` on some rows
 * and the owner's name on others splits a single bot session into two people in
 * the timeline. The owner's name is the one that agrees with the rest of the
 * row: `actorId` is already `actor.userId`, so writing the key's name beside the
 * owner's id would make the name and the id refer to different people. What
 * marks the write as a robot's is `actorType: API`, not the name — and the MCP
 * event log (`userName`) already uses exactly this value, so the two logs agree.
 */
export const mcpActorName = (actor: McpActor, user: UserEntity | null): string =>
  user?.name ?? actor.keyName;

/** Everyone in the workspace, for name-based assignee resolution. A tenant's
 *  user list is small; one page of 100 covers it without a second round-trip. */
const ALL_USERS = { page: 1, limit: 100 } as QueryUserDto;

/** Whether a failed name lookup may list the workspace back — see `unknownPerson`. */
const mayReadPeople = async (permissions: PermissionResolver, actor: McpActor): Promise<boolean> =>
  (await permissions.permissionsFor(actor.tenantId, actor.userId)).has(Permission.USER_READ);

/**
 * Reads return the whole record — every subtask, every comment in full, every
 * backlog item. They used to clip (20 subtasks, the latest 100 comments, 1,000
 * characters of each), so an assistant quietly worked from part of a ticket. A
 * reply too long for the client is paged by the MCP tool layer instead
 * (`presentation/mcp/mcp-paging.ts`), which loses nothing.
 *
 * This is only the batch size the "fetch everything" loops below read in.
 */
const FETCH_BATCH = 500;

/**
 * Every issue a query matches, read batch by batch. The repository caps nothing
 * itself, but one unbounded read of a big team is a large document; batching
 * keeps each round-trip sane while still ending with all of them.
 */
async function allIssues(
  getIssues: GetIssuesUseCase,
  tenantId: string,
  query: Partial<QueryIssueDto>,
  // Required, never defaulted: the kinds the caller may read. A read that
  // forgot it would hand a bug's title to a role that may not read bugs.
  readableKinds: readonly IssueKind[],
): Promise<IssueEntity[]> {
  const out: IssueEntity[] = [];
  for (let page = 1; ; page += 1) {
    const batch = (
      await getIssues.execute({
        tenantId,
        // '' keeps the private-board filter on: a key never reads someone's
        // personal task through a parent or a backlog item it can see.
        userId: '',
        query: { ...query, page, limit: FETCH_BATCH } as QueryIssueDto,
        readableKinds,
      })
    ).getValue();
    out.push(...batch.data);
    // A short batch is the last one — checked as well as `total`, so a wrong or
    // missing count can never spin this into an endless read.
    if (batch.data.length < FETCH_BATCH || out.length >= batch.total) return out;
  }
}

/** Names/emails, comma-separated, → the `{ id, name }` pairs a roadmap item stores.
 *  Each is resolved on its own so an unknown one fails with the choices. */
async function resolveAssignees(
  users: IUserRepository,
  tenantId: string,
  raw: string,
  /** Whether an unknown name may answer with the workspace's names — see `unknownPerson`. */
  mayReadPeople: boolean,
): Promise<Result<RoadmapAssignee[]>> {
  const wanted = raw
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  if (!wanted.length) return Result.ok([]);
  const people = await users.findByTenant(tenantId, ALL_USERS);
  const out: RoadmapAssignee[] = [];
  for (const name of wanted) {
    const person = resolvePerson(people.data, name);
    if (!person) {
      return Result.fail(unknownPerson('assignee', name, people.data, mayReadPeople));
    }
    if (!out.some((a) => a.id === person.id.toString())) {
      out.push({ id: person.id.toString(), name: person.name });
    }
  }
  return Result.ok(out);
}

/** A stored RelationType read as words for a human — `blocked_by` → "blocked by". */
const relationLabel = (rt: string): string => rt.replace(/_/g, ' ');

@Injectable()
export class GetMcpContextUseCase
  implements IUsecaseExecute<{ actor: McpActor }, Result<McpContextResponseDto>>
{
  constructor(
    private readonly getTeams: GetTeamsUseCase,
    private readonly getRoadmaps: GetRoadmapsUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    /**
     * Required, never `@Optional()` — an optional dependency on an
     * authorization check is fail-open.
     */
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({ actor }: { actor: McpActor }): Promise<Result<McpContextResponseDto>> {
    // This is one tool returning three independently-gated blocks, so it is
    // gated **per block**, not as a whole: the HTTP twin of each block
    // declares its own permission, and a caller who may read roadmaps but
    // not the user directory should get the roadmaps rather than a refusal
    // that hides them.
    //
    //   teams    → `teams.controller.ts`  GET /teams    @Requires(team.read)
    //   roadmaps → `roadmaps.controller.ts` GET /roadmaps @Requires(roadmap.read)
    //   people   → `users.controller.ts`   GET /users    @Requires(user.read)
    //
    // Resolved once, from the owner's current role, and shared by both MCP
    // surfaces because both call this use-case.
    const held = await this.permissions.permissionsFor(actor.tenantId, actor.userId);
    const mayReadTeams = held.has(Permission.TEAM_READ);
    const mayReadRoadmaps = held.has(Permission.ROADMAP_READ);
    const mayReadPeople = held.has(Permission.USER_READ);

    // A block the owner may not read is never *fetched*, let alone filtered
    // out afterwards — the rows do not enter the process at all.
    const [teams, roadmaps, people, owner] = await Promise.all([
      mayReadTeams
        ? this.getTeams.execute({ tenantId: actor.tenantId })
        : Promise.resolve(Result.ok([] as never[])),
      mayReadRoadmaps
        ? this.getRoadmaps.execute({ tenantId: actor.tenantId })
        : Promise.resolve(Result.ok([] as never[])),
      mayReadPeople
        ? this.users.findByTenant(actor.tenantId, ALL_USERS)
        : Promise.resolve({ data: [] as never[] }),
      this.users.findById(actor.userId),
    ]);

    return Result.ok({
      keyName: actor.keyName,
      userName: owner?.name ?? actor.keyName,
      userEmail: owner?.email ?? '',
      teams: teams
        .getValue()
        .filter((t) => !t.archived)
        .map((t) => ({
          id: t.id.toString(),
          name: t.name,
          issueType: t.issueType,
          isDefault: t.isDefault,
          statuses: t.statuses,
        })),
      roadmaps: roadmaps.getValue().map((r) => ({
        id: r.id.toString(),
        title: r.title,
        columns: columnsOf(r),
        itemCount: r.items.length,
      })),
      people: people.data.map((u) => ({
        id: u.id.toString(),
        name: u.name,
        email: u.email,
      })),
      // An empty block means two very different things; saying which is
      // the difference between an assistant asking an admin for access and
      // one concluding the workspace has no teams, roadmaps or members.
      teamsRestricted: !mayReadTeams,
      roadmapsRestricted: !mayReadRoadmaps,
      peopleRestricted: !mayReadPeople,
    });
  }
}

@Injectable()
export class McpCreateIssueUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpCreateIssueDto }, Result<McpIssueResponseDto>>
{
  constructor(
    private readonly getTeams: GetTeamsUseCase,
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly createIssue: CreateIssueUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpCreateIssueDto;
  }): Promise<Result<McpIssueResponseDto>> {
    const isBug = dto.kind === IssueKind.BUG;
    const teams = (await this.getTeams.execute({ tenantId: actor.tenantId })).getValue();

    const team = resolveTeam(teams, dto.team, dto.kind);
    if (!team) {
      return Result.fail(didYouMean('team', dto.team ?? '', teamChoices(teams, dto.kind)));
    }

    const status = resolveStatus(team.statuses, dto.status);
    if (!status) {
      return Result.fail(
        didYouMean(
          'status',
          dto.status ?? '',
          team.statuses.map((s) => s.label),
        ),
      );
    }

    // One name, or several separated by commas — an issue can be shared. Each is
    // resolved on its own so an unknown one still comes back with the choices
    // rather than silently assigning the rest.
    const assigneeIds: string[] = [];
    const wantedNames = (dto.assignee ?? '')
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);
    if (wantedNames.length) {
      const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
      for (const name of wantedNames) {
        const person = resolvePerson(people.data, name);
        if (!person) {
          return Result.fail(
            unknownPerson(
              'assignee',
              name,
              people.data,
              await mayReadPeople(this.permissions, actor),
            ),
          );
        }
        assigneeIds.push(person.id.toString());
      }
    }

    // A backlog item is addressed by its ref (`RM-6`) or uuid — the roadmap
    // holding it is found here, because the caller has no reason to know which one
    // that is. What gets stored on the issue is always the item's uuid: that's
    // what the app's own back-links (the item's Tasks panel) read.
    let roadmapId = '';
    let roadmapItemId = '';
    let roadmapItemLabel = '';
    if (dto.backlogItemId) {
      const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
      let found: RoadmapItemData | undefined;
      const owner = roadmaps.find((r) => (found = findRoadmapItem(r.items, dto.backlogItemId)));
      if (!owner || !found) return Result.fail(`Backlog item "${dto.backlogItemId}" not found`);
      roadmapId = owner.id.toString();
      roadmapItemId = found.id;
      roadmapItemLabel = found.title;
    }

    // parent: nest this new issue under an existing one as a subtask. The ref is
    // resolved to a uuid here (create stores parentId as an id), same as update_issue.
    let parentId = '';
    if (dto.parent) {
      const parent = await resolveIssueRef(this.issues, actor.tenantId, dto.parent);
      // Kind-checked, in the words a ghost ref gets: a parent the key's owner
      // can't read is one it can neither file under nor confirm exists.
      if (!parent || !mayReadIssueOfKind(await actorReadableKinds(this.permissions, actor), parent.kind)) {
        return Result.fail(`Parent issue "${dto.parent}" not found`);
      }
      parentId = parent.id.toString();
    }

    const actorUser = await this.users.findById(actor.userId);
    const created = await this.createIssue.execute({
      tenantId: actor.tenantId,
      // Attributed to the key's owner, so the item has a real author in the app's
      // activity trail; the MCP history below records that a robot typed it.
      createdBy: actor.userId,
      createdByName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
      readableKinds: await actorReadableKinds(this.permissions, actor),
      dto: {
        kind: dto.kind,
        title: dto.title,
        // Stored as HTML — the issue page renders markup, and raw text or
        // Markdown would lose every line break.
        description: dto.description !== undefined ? descriptionToHtml(dto.description) : undefined,
        status,
        teamId: team.id.toString(),
        assigneeIds: assigneeIds.length ? assigneeIds : undefined,
        startDate: dto.startDate,
        endDate: dto.endDate,
        estimate: isBug ? undefined : dto.estimate,
        severity: isBug ? dto.severity : undefined,
        parentId: parentId || undefined,
        roadmapId: roadmapId || undefined,
        roadmapItemId: roadmapItemId || undefined,
        roadmapItemLabel: roadmapItemLabel || undefined,
        // Files already in storage (upload_file), attached as the issue is filed
        // rather than in a follow-up update. Same defaults update_issue applies:
        // the name is all the issue page needs to draw a row.
        attachments: dto.attachments?.map((a) => ({
          url: a.url,
          name: a.name,
          contentType: a.contentType ?? '',
          size: a.size ?? 0,
        })),
      } as CreateIssueDto,
    });
    if (created.isFailure) return Result.fail(created.error as string);

    const issue = created.getValue();
    await this.log(actor, issue, team);
    return Result.ok(toIssueResponse(issue, team.name));
  }

  private async log(actor: McpActor, issue: IssueEntity, team: TeamEntity): Promise<void> {
    const actorUser = await this.users.findById(actor.userId);
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.CREATE_ISSUE,
      entity: issue.kind === IssueKind.BUG ? McpEntity.BUG : McpEntity.TASK,
      entityId: issue.id.toString(),
      entityRef: issue.shortId,
      entityTitle: issue.title,
      contextLabel: team.name,
      link: issueLink(issue.shortId || issue.id.toString()),
    });
    if (event.isSuccess) await this.events.append(event.getValue());
  }
}

@Injectable()
export class McpGetIssueUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpGetIssueDto }, Result<McpIssueDetailResponseDto>>
{
  constructor(
    private readonly getIssue: GetIssueUseCase,
    private readonly getIssues: GetIssuesUseCase,
    private readonly getComments: GetIssueCommentsUseCase,
    private readonly getTeams: GetTeamsUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpGetIssueDto;
  }): Promise<Result<McpIssueDetailResponseDto>> {
    const { isAdmin } = await actorRoleOf(this.permissions, actor);
    const readableKinds = await actorReadableKinds(this.permissions, actor);

    // GetIssueUseCase resolves the ref itself (findByRef), so no pre-resolve here.
    const found = await this.getIssue.execute({
      id: dto.issue,
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      isAdmin,
      // Narrowed to the kinds this owner may read, the way `issues.controller.ts`
      // narrows a JWT caller (Task 11b). The gate admits a holder of *either* issue
      // read; this decides which rows they get, so a bug-only key cannot open a task.
      readableKinds,
    });
    if (found.isFailure) return Result.fail(found.error as string);
    const { issue, parent } = found.getValue();
    const issueId = issue.id.toString();

    const teams = (await this.getTeams.execute({ tenantId: actor.tenantId })).getValue();
    const teamName = teams.find((t) => t.id.toString() === issue.teamId)?.name ?? '';

    // Every subtask and the whole thread (oldest first) — nothing clipped; the
    // tool pages a reply that is too long instead. Subtasks are narrowed to the
    // kinds the caller may read, like the read above (Task 11b).
    const children = await allIssues(this.getIssues, actor.tenantId, { parentId: [issueId] }, readableKinds);
    const allComments = (
      await this.getComments.execute({
        tenantId: actor.tenantId,
        issueId,
        // Same narrowing as the read above (Task 11b).
        readableKinds,
      })
    ).getValue();

    return Result.ok({
      id: issueId,
      kind: issue.kind,
      shortId: issue.shortId,
      title: issue.title,
      description: issue.description ?? '',
      status: issue.status,
      teamId: issue.teamId,
      teamName,
      assigneeNames: issue.assignees.map((a) => a.name),
      severity: issue.severity ?? '',
      estimate: issue.estimate ?? 0,
      startDate: issue.startDate ?? '',
      endDate: issue.endDate ?? '',
      labelKeys: issue.labelKeys,
      // The other half of the hierarchy. `subtasks` has always pointed down;
      // without this an assistant reading a child saw no sign it was nested at
      // all, so it would restate the parent's context as if it were new work.
      parentShortId: parent?.shortId ?? '',
      parentTitle: parent?.title ?? '',
      subtasks: children.map((s) => ({
        id: s.id.toString(),
        shortId: s.shortId,
        title: s.title,
        status: s.status,
      })),
      subtaskCount: children.length,
      // Reported because `update_issue.attachments` replaces the set: without
      // seeing what is already there, an assistant adding one screenshot would
      // silently drop every file someone else had attached.
      attachments: issue.attachments.map((a) => ({
        url: a.url,
        name: a.name,
        contentType: a.contentType,
        size: a.size,
      })),
      comments: allComments.map(toCommentDto),
      commentCount: allComments.length,
      link: issueLink(issue.shortId || issueId),
      updatedAt: issue.updatedAt,
    });
  }
}

@Injectable()
export class McpUpdateIssueUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpUpdateIssueDto }, Result<McpIssueResponseDto>>
{
  constructor(
    private readonly updateIssue: UpdateIssueUseCase,
    private readonly getTeams: GetTeamsUseCase,
    private readonly getRoadmaps: GetRoadmapsUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUpdateIssueDto;
  }): Promise<Result<McpIssueResponseDto>> {
    const actorUser = await this.users.findById(actor.userId);
    const { isAdmin } = await actorRoleOf(this.permissions, actor);
    const readableKinds = await actorReadableKinds(this.permissions, actor);

    // Ref → uuid before the write use-case, which is findById (uuid) only.
    const issue = await resolveIssueRef(this.issues, actor.tenantId, dto.issue);
    // A write gate on a split-read domain implies the corresponding read gate
    // (see `UpdateIssueUseCase`): this tool answers with the issue, so a key
    // whose owner holds `issue.write` but not `issue.read.bug` would read
    // every bug back through it. Refused here, in the *same words* a missing
    // ref gets, so a real bug, a ghost ref, a deleted issue and another
    // tenant's ref are indistinguishable. The use-case re-checks below.
    if (!issue || !mayReadIssueOfKind(readableKinds, issue.kind)) {
      return Result.fail(`Issue "${dto.issue}" not found`);
    }

    const teams = (await this.getTeams.execute({ tenantId: actor.tenantId })).getValue();
    const team = teams.find((t) => t.id.toString() === issue.teamId);

    const update: UpdateIssueDto = {};
    if (dto.title !== undefined) update.title = dto.title;
    if (dto.description !== undefined) update.description = descriptionToHtml(dto.description);
    if (dto.cycleId !== undefined) update.cycleId = dto.cycleId;
    if (dto.estimate !== undefined) update.estimate = dto.estimate;
    if (dto.severity !== undefined) update.severity = dto.severity;
    if (dto.startDate !== undefined) update.startDate = dto.startDate;
    if (dto.endDate !== undefined) update.endDate = dto.endDate;

    // assignee: REPLACES the whole set. '' (or blank) unassigns everyone.
    if (dto.assignee !== undefined) {
      const wantedNames = dto.assignee
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);
      const assigneeIds: string[] = [];
      if (wantedNames.length) {
        const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
        for (const name of wantedNames) {
          const person = resolvePerson(people.data, name);
          if (!person) {
            return Result.fail(
              unknownPerson(
                'assignee',
                name,
                people.data,
                await mayReadPeople(this.permissions, actor),
              ),
            );
          }
          assigneeIds.push(person.id.toString());
        }
      }
      update.assigneeIds = assigneeIds;
    }

    // labels: team label keys, REPLACES the whole set. [] clears.
    if (dto.labels !== undefined) {
      if (!team) return Result.fail('Only a team issue can carry labels');
      const labelKeys: string[] = [];
      for (const ref of dto.labels) {
        const label = resolveLabel(team.labels, ref);
        if (!label) {
          return Result.fail(
            didYouMean(
              'label',
              ref,
              team.labels.map((l) => l.name),
            ),
          );
        }
        labelKeys.push(label.key);
      }
      update.labelKeys = labelKeys;
    }

    // attachments: files already in storage (upload_file), REPLACES the whole set
    // — [] clears it. Defaults fill in what a caller may not have kept: a name is
    // all the issue page needs to render a row, the rest only sharpens it.
    if (dto.attachments !== undefined) {
      update.attachments = dto.attachments.map((a) => ({
        url: a.url,
        name: a.name,
        contentType: a.contentType ?? '',
        size: a.size ?? 0,
      }));
    }

    // parent: ref/id to nest under; '' detaches.
    if (dto.parent !== undefined) {
      if (dto.parent === '') {
        update.parentId = '';
      } else {
        const parent = await resolveIssueRef(this.issues, actor.tenantId, dto.parent);
        // Kind-checked, in the words a ghost ref gets: a parent the key's owner
      // can't read is one it can neither file under nor confirm exists.
      if (!parent || !mayReadIssueOfKind(await actorReadableKinds(this.permissions, actor), parent.kind)) {
        return Result.fail(`Parent issue "${dto.parent}" not found`);
      }
        update.parentId = parent.id.toString();
      }
    }

    // backlogItem: ref/id to link; '' unlinks. The roadmap holding it is resolved
    // here — only the item's uuid is stored, exactly as create_issue does.
    if (dto.backlogItem !== undefined) {
      if (dto.backlogItem === '') {
        update.roadmapItemId = '';
        update.roadmapItemLabel = '';
      } else {
        const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
        let match: RoadmapItemData | undefined;
        const owner = roadmaps.find((r) => (match = findRoadmapItem(r.items, dto.backlogItem)));
        if (!owner || !match) return Result.fail(`Backlog item "${dto.backlogItem}" not found`);
        update.roadmapId = owner.id.toString();
        update.roadmapItemId = match.id;
        update.roadmapItemLabel = match.title;
      }
    }

    const result = await this.updateIssue.execute({
      id: issue.id.toString(),
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      // The key OWNER's name, never the key's own — see `mcpActorName`.
      requesterName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
      isAdmin,
      readableKinds,
      dto: update,
    });
    if (result.isFailure) return Result.fail(result.error as string);

    const saved = result.getValue();
    const teamName = team?.name ?? '';
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.UPDATE_ISSUE,
      entity: saved.kind === IssueKind.BUG ? McpEntity.BUG : McpEntity.TASK,
      entityId: saved.id.toString(),
      entityRef: saved.shortId,
      entityTitle: saved.title,
      contextLabel: teamName,
      link: issueLink(saved.shortId || saved.id.toString()),
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok(toIssueResponse(saved, teamName));
  }
}

@Injectable()
export class McpSetStatusUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpSetStatusDto }, Result<McpIssueResponseDto>>
{
  constructor(
    private readonly setStatus: SetIssueStatusUseCase,
    private readonly getTeams: GetTeamsUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpSetStatusDto;
  }): Promise<Result<McpIssueResponseDto>> {
    const actorUser = await this.users.findById(actor.userId);
    const { isAdmin } = await actorRoleOf(this.permissions, actor);
    const readableKinds = await actorReadableKinds(this.permissions, actor);

    const issue = await resolveIssueRef(this.issues, actor.tenantId, dto.issue);
    // Same rule as `update_issue`: the write gate implies the read gate, and
    // the refusal is worded identically to a missing ref.
    if (!issue || !mayReadIssueOfKind(readableKinds, issue.kind)) {
      return Result.fail(`Issue "${dto.issue}" not found`);
    }

    const teams = (await this.getTeams.execute({ tenantId: actor.tenantId })).getValue();
    const team = teams.find((t) => t.id.toString() === issue.teamId);

    // Validate the status against the issue's own team board. A personal task has
    // no team columns to check against, so its status passes through unchanged.
    let status = dto.status;
    if (team) {
      const resolved = resolveStatus(team.statuses, dto.status);
      if (!resolved) {
        return Result.fail(
          didYouMean(
            'status',
            dto.status,
            team.statuses.map((s) => s.label),
          ),
        );
      }
      status = resolved;
    }

    const result = await this.setStatus.execute({
      id: issue.id.toString(),
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      // The key OWNER's name — see `mcpActorName`.
      requesterName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
      isAdmin,
      readableKinds,
      status,
    });
    if (result.isFailure) return Result.fail(result.error as string);

    const saved = result.getValue();
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.SET_STATUS,
      entity: saved.kind === IssueKind.BUG ? McpEntity.BUG : McpEntity.TASK,
      entityId: saved.id.toString(),
      entityRef: saved.shortId,
      entityTitle: saved.title,
      contextLabel: team?.name ?? '',
      link: issueLink(saved.shortId || saved.id.toString()),
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok(toIssueResponse(saved, team?.name ?? ''));
  }
}

@Injectable()
export class McpDeleteIssueUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpDeleteIssueDto }, Result<McpDeletedIssueResponseDto>>
{
  constructor(
    private readonly deleteIssue: DeleteIssueUseCase,
    private readonly getIssues: GetIssuesUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpDeleteIssueDto;
  }): Promise<Result<McpDeletedIssueResponseDto>> {
    const actorUser = await this.users.findById(actor.userId);
    const { isAdmin, canDeleteBug } = await actorRoleOf(this.permissions, actor);

    // Ref → uuid, and a snapshot of the entity read *before* the hard delete — the
    // delete use-case cascades nothing, so this is the only forensic trace left.
    const issue = await resolveIssueRef(this.issues, actor.tenantId, dto.issue);
    // Ruling P42: this is the fifth write site on the split-read domain, and
    // the "a write gate implies the read gate" rule had not been applied to
    // it. The snapshot below returns the deleted issue's title, so a role
    // holding `issue.delete.bug` without `issue.read.bug` — expressible from
    // the Roles screen — could read a bug by deleting it. Answers exactly what
    // a ref matching nothing answers, or the refusal is an existence oracle.
    const readableKinds = await actorReadableKinds(this.permissions, actor);
    if (!issue || !readableKinds.includes(issue.kind)) {
      return Result.fail(`Issue "${dto.issue}" not found`);
    }
    const issueId = issue.id.toString();

    // A delete cannot orphan subtasks (Q#4). The count is authoritative and owner-
    // blind (`countChildren`) so a *personal* child still blocks the delete; the
    // listed refs come from the privacy-filtered read, so the message never leaks
    // another user's private task title. If some children are private, the count
    // exceeds the list and we say so rather than under-reporting.
    const childCount = await this.issues.countChildren(actor.tenantId, issueId);
    if (childCount > 0) {
      // Narrowed to what the caller may read. The count that blocks the
      // delete (`countChildren`) stays kind-blind and authoritative, so an
      // unreadable child still refuses it and still shows up in the
      // "and N more" tail — the message keeps explaining itself without
      // putting a bug's title in front of a role that may not read bugs.
      const visible = await allIssues(this.getIssues, actor.tenantId, { parentId: [issueId] }, readableKinds);
      const shown = visible.map((k) => `${k.shortId} · ${k.title}`).join(', ');
      const hidden = childCount - visible.length;
      const tail = hidden > 0 ? `${shown ? ', ' : ''}and ${hidden} more` : '';
      return Result.fail(
        `Cannot delete ${issue.shortId || issueId} — it still has ${childCount} subtask(s): ` +
          `${shown}${tail}. Move or delete them first.`,
      );
    }

    const snapshot: McpDeletedIssueResponseDto = {
      id: issueId,
      kind: issue.kind,
      shortId: issue.shortId,
      title: issue.title,
    };

    const result = await this.deleteIssue.execute({
      id: issueId,
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      // The key OWNER's name — see `mcpActorName`.
      requesterName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
      readableKinds,
      isAdmin,
      canDeleteBug,
    });
    if (result.isFailure) return Result.fail(result.error as string);

    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.DELETE_ISSUE,
      entity: issue.kind === IssueKind.BUG ? McpEntity.BUG : McpEntity.TASK,
      entityId: issueId,
      entityRef: issue.shortId,
      entityTitle: issue.title,
      contextLabel: '',
      link: issueLink(issue.shortId || issueId),
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok(snapshot);
  }
}

@Injectable()
export class McpListCommentsUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpListCommentsDto }, Result<McpCommentDto[]>>
{
  constructor(
    private readonly getIssue: GetIssueUseCase,
    private readonly getComments: GetIssueCommentsUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpListCommentsDto;
  }): Promise<Result<McpCommentDto[]>> {
    const { isAdmin } = await actorRoleOf(this.permissions, actor);
    const readableKinds = await actorReadableKinds(this.permissions, actor);

    // Resolve the ref *and* confirm the key may see this issue in one step —
    // GetIssueUseCase enforces tenant + personal-task privacy. A ref the actor
    // can't read comes back "not found" here, never leaking the thread.
    const found = await this.getIssue.execute({
      id: dto.issue,
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      isAdmin,
      // Narrowed to the kinds this owner may read, the way `issues.controller.ts`
      // narrows a JWT caller (Task 11b). The gate admits a holder of *either* issue
      // read; this decides which rows they get, so a bug-only key cannot open a task.
      readableKinds,
    });
    if (found.isFailure) return Result.fail(found.error as string);

    const comments = (
      await this.getComments.execute({
        tenantId: actor.tenantId,
        issueId: found.getValue().issue.id.toString(),
        // Same narrowing as the read above (Task 11b).
        readableKinds,
      })
    ).getValue();
    // The whole thread, oldest first — the tool pages it if it runs long.
    return Result.ok(comments.map(toCommentDto));
  }
}

@Injectable()
export class McpAddCommentUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpAddCommentDto }, Result<McpCommentResultDto>>
{
  constructor(
    private readonly createComment: CreateIssueCommentUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpAddCommentDto;
  }): Promise<Result<McpCommentResultDto>> {
    const actorUser = await this.users.findById(actor.userId);

    // The comment use-case takes the issue's uuid, so resolve the ref first.
    const issue = await resolveIssueRef(this.issues, actor.tenantId, dto.issue);
    // A comment is a write to the thread, and the thread is a window onto the
    // issue: an unreadable kind answers exactly like a ref matching nothing.
    if (!issue || !mayReadIssueOfKind(await actorReadableKinds(this.permissions, actor), issue.kind)) {
      return Result.fail(`Issue "${dto.issue}" not found`);
    }

    // Names/emails → userIds before they reach the DTO, so the @mention webhook
    // pings the right people.
    const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
    const mentions = resolveMentions(
      people.data,
      dto.mentions,
      await mayReadPeople(this.permissions, actor),
    );
    if (mentions.isFailure) return Result.fail(mentions.error as string);

    const created = await this.createComment.execute({
      tenantId: actor.tenantId,
      issueId: issue.id.toString(),
      authorId: actor.userId,
      authorName: actorUser?.name ?? actor.keyName,
      dto: {
        // Convert Markdown to the editor's HTML so a ```code``` fence or a
        // **bold** line renders instead of showing literal markup, and a single
        // newline stays a line break (a comment is chat, not a doc page); HTML
        // the caller sent passes straight through.
        body: descriptionToHtml(dto.body),
        parentId: dto.replyTo,
        mentions: mentions.getValue(),
        // Already-stored URLs (upload_file); the comment carries the link, not
        // the bytes, exactly as the web composer does.
        images: dto.images,
      },
    });
    if (created.isFailure) return Result.fail(created.error as string);

    const comment = created.getValue();
    await logCommentEvent(
      this.events,
      this.users,
      actor,
      McpTool.ADD_COMMENT,
      comment.id.toString(),
      issue,
    );
    return Result.ok(toCommentResult(comment, issue));
  }
}

@Injectable()
export class McpUpdateCommentUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpUpdateCommentDto }, Result<McpCommentResultDto>>
{
  constructor(
    private readonly updateComment: UpdateIssueCommentUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUpdateCommentDto;
  }): Promise<Result<McpCommentResultDto>> {
    const issue = await resolveIssueRef(this.issues, actor.tenantId, dto.issue);
    // A comment is a write to the thread, and the thread is a window onto the
    // issue: an unreadable kind answers exactly like a ref matching nothing.
    if (!issue || !mayReadIssueOfKind(await actorReadableKinds(this.permissions, actor), issue.kind)) {
      return Result.fail(`Issue "${dto.issue}" not found`);
    }

    // mentions REPLACES the set; only resolve when the caller sent the field so an
    // omitted `mentions` leaves the existing ones untouched.
    let mentions: string[] | undefined;
    if (dto.mentions !== undefined) {
      const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
      const resolved = resolveMentions(
        people.data,
        dto.mentions,
        await mayReadPeople(this.permissions, actor),
      );
      if (resolved.isFailure) return Result.fail(resolved.error as string);
      mentions = resolved.getValue();
    }

    const result = await this.updateComment.execute({
      tenantId: actor.tenantId,
      issueId: issue.id.toString(),
      commentId: dto.comment,
      userId: actor.userId,
      // Only convert when a body was actually sent — an omitted body means "leave
      // it unchanged", so it must stay undefined rather than becoming ''.
      // `images` follows the same rule: sent = replace the set, omitted = leave it.
      dto: {
        body: dto.body !== undefined ? descriptionToHtml(dto.body) : undefined,
        mentions,
        images: dto.images,
      },
    });
    // Surfaces COMMENT_FORBIDDEN ("You can only edit your own comments") verbatim.
    if (result.isFailure) return Result.fail(result.error as string);

    const comment = result.getValue();
    await logCommentEvent(
      this.events,
      this.users,
      actor,
      McpTool.UPDATE_COMMENT,
      comment.id.toString(),
      issue,
    );
    return Result.ok(toCommentResult(comment, issue));
  }
}

@Injectable()
export class McpDeleteCommentUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpDeleteCommentDto },
      Result<McpDeletedCommentResponseDto>
    >
{
  constructor(
    private readonly deleteComment: DeleteIssueCommentUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpDeleteCommentDto;
  }): Promise<Result<McpDeletedCommentResponseDto>> {
    const issue = await resolveIssueRef(this.issues, actor.tenantId, dto.issue);
    // A comment is a write to the thread, and the thread is a window onto the
    // issue: an unreadable kind answers exactly like a ref matching nothing.
    if (!issue || !mayReadIssueOfKind(await actorReadableKinds(this.permissions, actor), issue.kind)) {
      return Result.fail(`Issue "${dto.issue}" not found`);
    }

    const result = await this.deleteComment.execute({
      tenantId: actor.tenantId,
      issueId: issue.id.toString(),
      commentId: dto.comment,
      userId: actor.userId,
    });
    // Surfaces COMMENT_DELETE_FORBIDDEN ("You can only delete your own comments").
    if (result.isFailure) return Result.fail(result.error as string);

    await logCommentEvent(
      this.events,
      this.users,
      actor,
      McpTool.DELETE_COMMENT,
      dto.comment,
      issue,
    );
    return Result.ok({ id: dto.comment, issueShortId: issue.shortId });
  }
}

@Injectable()
export class McpCreateBacklogItemUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpCreateBacklogItemDto },
      Result<McpBacklogItemResponseDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly addItem: AddRoadmapItemUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpCreateBacklogItemDto;
  }): Promise<Result<McpBacklogItemResponseDto>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    if (!roadmaps.length) {
      return Result.fail('This workspace has no roadmap yet — create one in the app first');
    }

    const roadmap = resolveRoadmap(roadmaps, dto.roadmap);
    if (!roadmap) {
      return Result.fail(
        didYouMean(
          'roadmap',
          dto.roadmap ?? '',
          roadmaps.map((r) => r.title),
        ),
      );
    }

    const columns = columnsOf(roadmap);
    const phase = resolvePhase(columns, dto.phase);
    if (!phase) {
      return Result.fail(
        didYouMean(
          'column',
          dto.phase ?? '',
          columns.map((c) => c.label),
        ),
      );
    }

    const assignees = await resolveAssignees(
      this.users,
      actor.tenantId,
      dto.assignee ?? '',
      await mayReadPeople(this.permissions, actor),
    );
    if (assignees.isFailure) return Result.fail(assignees.error as string);

    const actorUser = await this.users.findById(actor.userId);
    // The item page renders HTML; text saved as-is loses every line break.
    const description = appendImages(descriptionToHtml(dto.description), dto.images);
    const added = await this.addItem.execute({
      id: roadmap.id.toString(),
      tenantId: actor.tenantId,
      item: {
        title: dto.title,
        description,
        // The card's cover — the same first-image pick the item page makes on save.
        imageUrl: firstImageUrl(description),
        phase,
        status: dto.status,
        difficulty: dto.difficulty,
        reach: dto.reach,
        impact: dto.impact,
        confidence: dto.confidence,
        effort: dto.effort,
        startDate: dto.startDate,
        endDate: dto.endDate,
        assignees: assignees.getValue(),
      },
      // Attributed to the key's owner, so the item has a real author in the
      // app's activity trail; the MCP history below records that a robot typed it.
      requesterId: actor.userId,
      requesterName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
    });
    if (added.isFailure) return Result.fail(added.error as string);

    const { item } = added.getValue();
    const roadmapId = roadmap.id.toString();
    const link = backlogItemLink(roadmapId, item.shortId || item.id);

    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.CREATE_BACKLOG_ITEM,
      entity: McpEntity.BACKLOG_ITEM,
      entityId: item.id,
      entityRef: item.shortId,
      entityTitle: item.title,
      contextLabel: roadmap.title,
      link,
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok({
      id: item.id,
      shortId: item.shortId ?? '',
      roadmapId,
      roadmapTitle: roadmap.title,
      title: item.title,
      phase: item.phase,
      status: item.status,
      riceScore: riceScore(item),
      link,
    });
  }
}

/** The roadmap holding a backlog item, by the item's ref (`RM-12`) or uuid. */
function findBacklogItem(
  roadmaps: RoadmapEntity[],
  ref: string,
): { roadmap: RoadmapEntity; item: RoadmapItemData } | null {
  for (const roadmap of roadmaps) {
    const item = findRoadmapItem(roadmap.items, ref);
    if (item) return { roadmap, item };
  }
  return null;
}

function toBacklogItemDetail(
  roadmap: RoadmapEntity,
  item: RoadmapItemData,
  changed = '',
  related: Pick<McpBacklogItemDetailDto, 'tickets' | 'comments'> = { tickets: [], comments: [] },
): McpBacklogItemDetailDto {
  const roadmapId = roadmap.id.toString();
  return {
    id: item.id,
    shortId: item.shortId ?? '',
    roadmapId,
    roadmapTitle: roadmap.title,
    title: item.title,
    description: item.description ?? '',
    phase: item.phase,
    phaseLabel: columnsOf(roadmap).find((c) => c.key === item.phase)?.label ?? item.phase,
    status: item.status,
    difficulty: item.difficulty,
    reach: item.reach,
    impact: item.impact,
    confidence: item.confidence,
    effort: item.effort,
    riceScore: riceScore(item),
    startDate: item.startDate ?? '',
    endDate: item.endDate ?? '',
    assigneeNames: (item.assignees ?? []).map((a) => a.name),
    okrLabel: item.okrLabel ?? '',
    createdByName: item.createdByName ?? '',
    imageUrl: item.imageUrl ?? '',
    link: backlogItemLink(roadmapId, item.shortId || item.id),
    changed,
    ...related,
  };
}

@Injectable()
export class McpGetBacklogItemUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpGetBacklogItemDto },
      Result<McpBacklogItemDetailDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly getIssues: GetIssuesUseCase,
    private readonly getTeams: GetTeamsUseCase,
    private readonly getComments: GetRoadmapItemCommentsUseCase,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpGetBacklogItemDto;
  }): Promise<Result<McpBacklogItemDetailDto>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    const found = findBacklogItem(roadmaps, dto.item);
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const { roadmap, item } = found;

    // The item in full is its body *and* the work under it and the discussion on
    // it — reading one without the other is how an assistant re-plans work that
    // is already filed, or misses a decision made in the thread.
    const [tickets, teams, comments] = await Promise.all([
      // Only the tickets of kinds the caller may read — a bug filed under the
      // item stays out of a tasks-only role's reply, as it does in the app.
      allIssues(
        this.getIssues,
        actor.tenantId,
        { roadmapItemId: [item.id] },
        await actorReadableKinds(this.permissions, actor),
      ),
      this.getTeams.execute({ tenantId: actor.tenantId }),
      this.getComments.execute({ tenantId: actor.tenantId, itemId: item.id }),
    ]);
    const teamName = new Map(teams.getValue().map((t) => [t.id.toString(), t.name]));
    return Result.ok(
      toBacklogItemDetail(roadmap, item, '', {
        tickets: tickets.map((i) => toIssueResponse(i, teamName.get(i.teamId) ?? '')),
        comments: comments.getValue().map(toCommentDto),
      }),
    );
  }
}

/**
 * Edit one backlog item through the same replace the board saves with, so the
 * server keeps owning what it owns there — the ref, `createdAt`/`startedAt`/
 * `completedAt` stamps, the creator — and the item's history records the change
 * like any other edit. The array is read and written back in one call, so the
 * window for a concurrent board save is the round-trip, not an assistant's turn.
 */
@Injectable()
export class McpUpdateBacklogItemUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpUpdateBacklogItemDto },
      Result<McpBacklogItemDetailDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly replaceItems: ReplaceRoadmapItemsUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUpdateBacklogItemDto;
  }): Promise<Result<McpBacklogItemDetailDto>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    if (!dto.item) return Result.fail('Pass the backlog item ref (RM-12) or id');
    const found = findBacklogItem(roadmaps, dto.item);
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const { roadmap, item } = found;

    const patch: Partial<RoadmapItemData> = {};
    const changed: string[] = [];
    if (dto.title !== undefined && dto.title.trim()) {
      patch.title = dto.title.trim();
      changed.push('title');
    }
    if (dto.phase !== undefined) {
      const columns = columnsOf(roadmap);
      const phase = resolvePhase(columns, dto.phase);
      if (!phase) {
        return Result.fail(
          didYouMean(
            'column',
            dto.phase,
            columns.map((c) => c.label),
          ),
        );
      }
      patch.phase = phase;
      changed.push('column');
    }
    for (const key of [
      'status',
      'difficulty',
      'reach',
      'impact',
      'confidence',
      'effort',
      'startDate',
      'endDate',
    ] as const) {
      if (dto[key] !== undefined) {
        (patch as Record<string, unknown>)[key] = dto[key];
        changed.push(key);
      }
    }
    if (dto.assignee !== undefined) {
      // REPLACES the set — the same rule update_issue follows; "" clears it.
      const assignees = await resolveAssignees(
        this.users,
        actor.tenantId,
        dto.assignee,
        await mayReadPeople(this.permissions, actor),
      );
      if (assignees.isFailure) return Result.fail(assignees.error as string);
      patch.assignees = assignees.getValue();
      changed.push('assignees');
    }
    if (dto.description !== undefined || dto.images?.length) {
      const base =
        dto.description !== undefined ? descriptionToHtml(dto.description) : item.description ?? '';
      patch.description = appendImages(base, dto.images);
      // Same rule as the item page's own save: the cover follows the body.
      patch.imageUrl = firstImageUrl(patch.description);
      changed.push(dto.description !== undefined ? 'description' : 'images');
    }
    if (!changed.length) return Result.fail('Nothing to update — pass at least one field');

    const actorUser = await this.users.findById(actor.userId);
    const replaced = await this.replaceItems.execute({
      id: roadmap.id.toString(),
      tenantId: actor.tenantId,
      dto: { items: roadmap.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) },
      requesterId: actor.userId,
      requesterName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
    });
    if (replaced.isFailure) return Result.fail(replaced.error as string);

    const saved = replaced.getValue();
    const updated = saved.items.find((i) => i.id === item.id) ?? { ...item, ...patch };
    const detail = toBacklogItemDetail(saved, updated, changed.join(', '));

    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.UPDATE_BACKLOG_ITEM,
      entity: McpEntity.BACKLOG_ITEM,
      entityId: updated.id,
      entityRef: updated.shortId,
      entityTitle: updated.title,
      contextLabel: saved.title,
      link: detail.link,
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok(detail);
  }
}

/**
 * Delete one backlog item, through the same whole-array replace the board saves
 * with — that is how the item page's own delete works, and it records the
 * `deleted` row in the roadmap's history.
 *
 * Refused while tickets are still filed under the item: they would keep pointing
 * at an item that no longer exists, and the board would show work against
 * nothing. The reply lists them so the caller can unlink or delete them first.
 */
@Injectable()
export class McpDeleteBacklogItemUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpDeleteBacklogItemDto },
      Result<McpDeletedBacklogItemDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly replaceItems: ReplaceRoadmapItemsUseCase,
    private readonly getIssues: GetIssuesUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpDeleteBacklogItemDto;
  }): Promise<Result<McpDeletedBacklogItemDto>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    const found = findBacklogItem(roadmaps, dto.item);
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const { roadmap, item } = found;
    const ref = item.shortId || item.id;

    // Every ticket blocks the delete, readable or not — an unreadable bug must
    // not be orphaned. Only the readable ones are named; the rest are counted.
    const tickets = await allIssues(
      this.getIssues,
      actor.tenantId,
      { roadmapItemId: [item.id] },
      ALL_ISSUE_KINDS,
    );
    if (tickets.length) {
      const readable = await actorReadableKinds(this.permissions, actor);
      const named = tickets.filter((t) => mayReadIssueOfKind(readable, t.kind));
      const hidden = tickets.length - named.length;
      const list = named.map((t) => `${t.shortId} · ${t.title}`).join(', ');
      const tail = hidden > 0 ? `${list ? ', ' : ''}and ${hidden} more` : '';
      return Result.fail(
        `Cannot delete ${ref} — ${tickets.length} ticket(s) are still filed under it: ` +
          `${list}${tail}. ` +
          'Unlink them (update_issue with backlogItem "") or delete them first.',
      );
    }

    const actorUser = await this.users.findById(actor.userId);
    const replaced = await this.replaceItems.execute({
      id: roadmap.id.toString(),
      tenantId: actor.tenantId,
      dto: { items: roadmap.items.filter((i) => i.id !== item.id) },
      requesterId: actor.userId,
      requesterName: mcpActorName(actor, actorUser),
      actorType: AuditActor.API,
    });
    if (replaced.isFailure) return Result.fail(replaced.error as string);

    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.DELETE_BACKLOG_ITEM,
      entity: McpEntity.BACKLOG_ITEM,
      entityId: item.id,
      entityRef: item.shortId,
      entityTitle: item.title,
      contextLabel: roadmap.title,
      // The item is gone; the roadmap is the nearest page that still exists.
      link: `/roadmaps/${roadmap.id.toString()}`,
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok({
      id: item.id,
      shortId: item.shortId ?? '',
      title: item.title,
      roadmapTitle: roadmap.title,
    });
  }
}

@Injectable()
export class McpListBacklogItemCommentsUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpListBacklogItemCommentsDto },
      Result<McpCommentDto[]>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly getComments: GetRoadmapItemCommentsUseCase,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpListBacklogItemCommentsDto;
  }): Promise<Result<McpCommentDto[]>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    const found = findBacklogItem(roadmaps, dto.item);
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const comments = (
      await this.getComments.execute({ tenantId: actor.tenantId, itemId: found.item.id })
    ).getValue();
    return Result.ok(comments.map(toCommentDto));
  }
}

@Injectable()
export class McpAddBacklogItemCommentUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpAddBacklogItemCommentDto },
      Result<McpBacklogItemCommentResultDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly createComment: CreateRoadmapItemCommentUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpAddBacklogItemCommentDto;
  }): Promise<Result<McpBacklogItemCommentResultDto>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    const found = findBacklogItem(roadmaps, dto.item ?? '');
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const { roadmap, item } = found;

    // Names/emails → userIds, so the @mention ping reaches the right people.
    const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
    const mentions = resolveMentions(
        people.data,
        dto.mentions,
        await mayReadPeople(this.permissions, actor),
      );
    if (mentions.isFailure) return Result.fail(mentions.error as string);

    const actorUser = await this.users.findById(actor.userId);
    const created = await this.createComment.execute({
      tenantId: actor.tenantId,
      roadmapId: roadmap.id.toString(),
      itemId: item.id,
      authorId: actor.userId,
      authorName: actorUser?.name ?? actor.keyName,
      // Same conversion as an issue comment: Markdown renders, a single newline
      // stays a line break, HTML passes straight through.
      dto: {
        body: descriptionToHtml(dto.body),
        parentId: dto.replyTo,
        mentions: mentions.getValue(),
        images: dto.images,
      },
    });
    if (created.isFailure) return Result.fail(created.error as string);

    const comment = created.getValue();
    await logBacklogCommentEvent(
      this.events,
      actorUser,
      actor,
      McpTool.ADD_BACKLOG_ITEM_COMMENT,
      comment.id.toString(),
      roadmap,
      item,
    );
    return Result.ok(toBacklogCommentResult(comment, roadmap, item));
  }
}

@Injectable()
export class McpUpdateBacklogItemCommentUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpUpdateBacklogItemCommentDto },
      Result<McpBacklogItemCommentResultDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly updateComment: UpdateRoadmapItemCommentUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()` — an optional authorization dependency is
    // fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUpdateBacklogItemCommentDto;
  }): Promise<Result<McpBacklogItemCommentResultDto>> {
    const actorUser = await this.users.findById(actor.userId);

    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    const found = findBacklogItem(roadmaps, dto.item ?? '');
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const { roadmap, item } = found;

    // mentions REPLACES the set; omitted leaves the existing ones untouched.
    let mentions: string[] | undefined;
    if (dto.mentions !== undefined) {
      const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
      const resolved = resolveMentions(
        people.data,
        dto.mentions,
        await mayReadPeople(this.permissions, actor),
      );
      if (resolved.isFailure) return Result.fail(resolved.error as string);
      mentions = resolved.getValue();
    }

    const result = await this.updateComment.execute({
      tenantId: actor.tenantId,
      itemId: item.id,
      commentId: dto.comment ?? '',
      userId: actor.userId,
      dto: {
        body: dto.body !== undefined ? descriptionToHtml(dto.body) : undefined,
        mentions,
        images: dto.images,
      },
    });
    // Surfaces COMMENT_FORBIDDEN ("You can only edit your own comments") verbatim.
    if (result.isFailure) return Result.fail(result.error as string);

    const comment = result.getValue();
    await logBacklogCommentEvent(
      this.events,
      actorUser,
      actor,
      McpTool.UPDATE_BACKLOG_ITEM_COMMENT,
      comment.id.toString(),
      roadmap,
      item,
    );
    return Result.ok(toBacklogCommentResult(comment, roadmap, item));
  }
}

@Injectable()
export class McpDeleteBacklogItemCommentUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpDeleteBacklogItemCommentDto },
      Result<McpDeletedBacklogItemCommentDto>
    >
{
  constructor(
    private readonly getRoadmaps: GetRoadmapsUseCase,
    private readonly deleteComment: DeleteRoadmapItemCommentUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpDeleteBacklogItemCommentDto;
  }): Promise<Result<McpDeletedBacklogItemCommentDto>> {
    const actorUser = await this.users.findById(actor.userId);

    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
    const found = findBacklogItem(roadmaps, dto.item);
    if (!found) return Result.fail(`Backlog item "${dto.item}" not found`);
    const { roadmap, item } = found;

    const result = await this.deleteComment.execute({
      tenantId: actor.tenantId,
      itemId: item.id,
      commentId: dto.comment,
      userId: actor.userId,
    });
    // Surfaces COMMENT_DELETE_FORBIDDEN ("You can only delete your own comments").
    if (result.isFailure) return Result.fail(result.error as string);

    await logBacklogCommentEvent(
      this.events,
      actorUser,
      actor,
      McpTool.DELETE_BACKLOG_ITEM_COMMENT,
      dto.comment,
      roadmap,
      item,
    );
    return Result.ok({ id: dto.comment, itemShortId: item.shortId ?? '' });
  }
}

@Injectable()
export class McpCreateDocUseCase
  implements IUsecaseExecute<{ actor: McpActor; dto: McpCreateDocDto }, Result<McpDocResponseDto>>
{
  constructor(
    private readonly createDoc: CreateDocUseCase,
    private readonly updatePage: UpdateDocPageUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpCreateDocDto;
  }): Promise<Result<McpDocResponseDto>> {
    const actorUser = await this.users.findById(actor.userId);
    const author = { userId: actor.userId, name: actorUser?.name ?? actor.keyName };

    const created = await this.createDoc.execute({
      tenantId: actor.tenantId,
      author,
      actorType: AuditActor.API,
      dto: { title: dto.title, tags: dto.tags } as CreateDocDto,
    });
    if (created.isFailure) return Result.fail(created.error as string);

    // A new doc already carries one page named after it. The write-up goes
    // there, so the doc opens on the text instead of an empty page the user has
    // to notice and fill in themselves.
    const { doc, pages } = created.getValue();
    const page = pages[0];
    const docId = doc.id.toString();
    const pageId = page.id.toString();

    const content = stripEchoedTitle(docBodyToHtml(dto.content), doc.title);
    if (content) {
      const written = await this.updatePage.execute({
        docId,
        pageId,
        tenantId: actor.tenantId,
        author,
        actorType: AuditActor.API,
        dto: { content } as UpdateDocPageDto,
      });
      if (written.isFailure) return Result.fail(written.error as string);
    }

    const link = docPageLink(docId, pageId);
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: author.name,
      clientName: actor.clientName,
      tool: McpTool.CREATE_DOC,
      entity: McpEntity.DOC,
      entityId: docId,
      entityTitle: doc.title,
      // A doc has no team or roadmap behind it; its tags are the nearest thing
      // to the context the other history rows show.
      contextLabel: doc.tags.join(', '),
      link,
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok({ id: docId, pageId, title: doc.title, tags: doc.tags, link });
  }
}

@Injectable()
export class McpUpdateDocUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpUpdateDocDto }, Result<McpUpdatedDocResponseDto>>
{
  constructor(
    private readonly getDoc: GetDocUseCase,
    private readonly updateDoc: UpdateDocUseCase,
    private readonly updatePage: UpdateDocPageUseCase,
    private readonly createPage: CreateDocPageUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUpdateDocDto;
  }): Promise<Result<McpUpdatedDocResponseDto>> {
    const actorUser = await this.users.findById(actor.userId);
    const author = { userId: actor.userId, name: actorUser?.name ?? actor.keyName };

    const wantsTitleOrTags = dto.title !== undefined || dto.tags !== undefined;
    if (!wantsTitleOrTags && dto.content === undefined && !dto.appendPage) {
      return Result.fail('Nothing to update — pass title, tags, content or appendPage.');
    }

    // Resolve the doc (ref or id) once, and read its pages so the default page and
    // any explicit `page` can be found. GetDocUseCase enforces the tenant.
    const found = await this.getDoc.execute({ id: dto.doc, tenantId: actor.tenantId });
    if (found.isFailure) return Result.fail(found.error as string);
    const { doc, pages } = found.getValue();
    const docId = doc.id.toString();

    // The operations have no shared transaction, so they run in a fixed order and
    // each success is recorded; a later failure reports what already went through
    // rather than pretending the whole call succeeded or all of it rolled back.
    const changed: string[] = [];
    let linkPageId = pages[0]?.id.toString() ?? '';

    // 1) Doc-level metadata.
    if (wantsTitleOrTags) {
      const meta = await this.updateDoc.execute({
        id: docId,
        tenantId: actor.tenantId,
        dto: { title: dto.title, tags: dto.tags } as UpdateDocDto,
      });
      if (meta.isFailure) return Result.fail(meta.error as string);
      if (dto.title !== undefined) changed.push('renamed');
      if (dto.tags !== undefined) changed.push('retagged');
    }

    // 2) Replace one page's body. The target is the given `page`, else the doc's
    //    first page (pages come back ordered, so pages[0] is the opening page —
    //    the same one create_doc writes into).
    if (dto.content !== undefined) {
      const target = dto.page
        ? pages.find((p) => p.id.toString() === dto.page)
        : pages[0];
      if (!target) {
        return this.partial(changed, `Page "${dto.page}" not found in this doc`);
      }
      const pageId = target.id.toString();
      const content = stripEchoedTitle(docBodyToHtml(dto.content), target.title);
      const written = await this.updatePage.execute({
        docId,
        pageId,
        tenantId: actor.tenantId,
        author,
        actorType: AuditActor.API,
        dto: { content } as UpdateDocPageDto,
      });
      if (written.isFailure) return this.partial(changed, written.error as string);
      linkPageId = pageId;
      changed.push('edited a page');
    }

    // 3) Append a brand-new page.
    if (dto.appendPage) {
      const created = await this.createPage.execute({
        docId,
        tenantId: actor.tenantId,
        author,
        actorType: AuditActor.API,
        dto: {
          title: dto.appendPage.title,
          content: stripEchoedTitle(
            docBodyToHtml(dto.appendPage.content),
            dto.appendPage.title,
          ),
        } as CreateDocPageDto,
      });
      if (created.isFailure) return this.partial(changed, created.error as string);
      linkPageId = created.getValue().id.toString();
      changed.push('added a page');
    }

    // The metadata write, if any, returned a fresh doc; otherwise the read is
    // still current for title/tags. Re-read is unnecessary — nothing else changed
    // the doc-level fields.
    const title = dto.title ?? doc.title;
    const tags = dto.tags ?? doc.tags;
    const link = docPageLink(docId, linkPageId);

    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: author.name,
      clientName: actor.clientName,
      tool: McpTool.UPDATE_DOC,
      entity: McpEntity.DOC,
      entityId: docId,
      entityTitle: title,
      contextLabel: tags.join(', '),
      link,
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok({ id: docId, title, tags, link, changed: changed.join(', ') });
  }

  /** A later step failed after an earlier one committed — say which succeeded so
   *  the caller sees the doc is half-edited rather than untouched. */
  private partial(done: string[], error: string): Result<McpUpdatedDocResponseDto> {
    if (!done.length) return Result.fail(error);
    return Result.fail(`Partially applied (${done.join(', ')}), then failed: ${error}`);
  }
}

@Injectable()
export class McpSearchIssuesUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpSearchIssuesDto }, Result<McpIssueSearchResultDto>>
{
  constructor(
    private readonly getTeams: GetTeamsUseCase,
    private readonly getIssues: GetIssuesUseCase,
    private readonly getRoadmaps: GetRoadmapsUseCase,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpSearchIssuesDto;
  }): Promise<Result<McpIssueSearchResultDto>> {
    const readableKinds = await actorReadableKinds(this.permissions, actor);
    const teams = (await this.getTeams.execute({ tenantId: actor.tenantId })).getValue();
    const byId = new Map(teams.map((t) => [t.id.toString(), t.name]));

    let teamId: string | undefined;
    if (dto.team) {
      const team = resolveTeam(teams, dto.team, dto.kind ?? IssueKind.TASK);
      if (!team) {
        return Result.fail(
          didYouMean('team', dto.team, teamChoices(teams, dto.kind ?? IssueKind.TASK)),
        );
      }
      teamId = team.id.toString();
    }

    let assigneeId: string | undefined;
    if (dto.assignee) {
      const people = await this.users.findByTenant(actor.tenantId, ALL_USERS);
      const person = resolvePerson(people.data, dto.assignee);
      if (!person) {
        return Result.fail(
          unknownPerson(
            'assignee',
            dto.assignee,
            people.data,
            await mayReadPeople(this.permissions, actor),
          ),
        );
      }
      assigneeId = person.id.toString();
    }

    // parent: list an issue's subtasks. Resolve the ref to a uuid — parentId is
    // stored as an id — so "search_issues parent: ENG-14" reads ENG-14’s children.
    let parentId: string[] | undefined;
    if (dto.parent) {
      const parent = await resolveIssueRef(this.issues, actor.tenantId, dto.parent);
      // Kind-checked, in the words a ghost ref gets: a parent the key's owner
      // can't read is one it can neither file under nor confirm exists.
      if (!parent || !mayReadIssueOfKind(await actorReadableKinds(this.permissions, actor), parent.kind)) {
        return Result.fail(`Parent issue "${dto.parent}" not found`);
      }
      parentId = [parent.id.toString()];
    }

    // backlog: list the tickets filed under a roadmap item. The ref/uuid is
    // resolved to the item's uuid across every roadmap — the same lookup
    // create_issue uses — because the issue stores that uuid, not the ref.
    let roadmapItemId: string[] | undefined;
    if (dto.backlog) {
      const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();
      let found: RoadmapItemData | undefined;
      const owner = roadmaps.find((r) => (found = findRoadmapItem(r.items, dto.backlog)));
      if (!owner || !found) return Result.fail(`Backlog item "${dto.backlog}" not found`);
      roadmapItemId = [found.id];
    }

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 50;
    // userId '' keeps the private-board filter on, so a key can never read
    // someone's personal tasks.
    const result = await this.getIssues.execute({
      tenantId: actor.tenantId,
      userId: '',
      // Narrowed to the kinds this owner may read, the way `issues.controller.ts`
      // narrows a JWT caller (Task 11b). The gate admits a holder of *either* issue
      // read; this decides which rows they get, so a bug-only key cannot open a task.
      readableKinds,
      query: {
        search: dto.search,
        kind: dto.kind ? [dto.kind] : undefined,
        teamId,
        assigneeId: assigneeId ? [assigneeId] : undefined,
        parentId,
        roadmapItemId,
        page,
        limit,
      } as QueryIssueDto,
    });

    // A real page of the database, with the total — so a search that matches 300
    // says so and the caller asks for page 2, instead of silently getting 20.
    const found = result.getValue();
    return Result.ok({
      issues: found.data.map((i) => toIssueResponse(i, byId.get(i.teamId) ?? '')),
      total: found.total,
      page,
      pageCount: Math.max(1, Math.ceil(found.total / limit)),
    });
  }
}

@Injectable()
export class McpListBacklogItemsUseCase
  implements
    IUsecaseExecute<
      { actor: McpActor; dto: McpListBacklogItemsDto },
      Result<McpBacklogItemBriefDto[]>
    >
{
  constructor(private readonly getRoadmaps: GetRoadmapsUseCase) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpListBacklogItemsDto;
  }): Promise<Result<McpBacklogItemBriefDto[]>> {
    const roadmaps = (await this.getRoadmaps.execute({ tenantId: actor.tenantId })).getValue();

    // A named roadmap narrows the browse; omitted lists every one. An unknown name
    // fails with the choices rather than silently returning nothing.
    let pool = roadmaps;
    if (dto.roadmap) {
      const roadmap = resolveRoadmap(roadmaps, dto.roadmap);
      if (!roadmap) {
        return Result.fail(
          didYouMean(
            'roadmap',
            dto.roadmap,
            roadmaps.map((r) => r.title),
          ),
        );
      }
      pool = [roadmap];
    }

    const items: McpBacklogItemBriefDto[] = [];
    for (const roadmap of pool) {
      const roadmapId = roadmap.id.toString();
      for (const item of roadmap.items) {
        items.push({
          shortId: item.shortId ?? '',
          title: item.title,
          phase: item.phase,
          status: item.status,
          riceScore: riceScore(item),
          roadmapTitle: roadmap.title,
          link: backlogItemLink(roadmapId, item.shortId || item.id),
        });
      }
    }
    // Every item — the tool pages a reply that runs long.
    return Result.ok(items);
  }
}

@Injectable()
export class McpLinkIssuesUseCase
  implements IUsecaseExecute<{ actor: McpActor; dto: McpLinkIssuesDto }, Result<McpLinkResultDto>>
{
  constructor(
    private readonly createLink: CreateIssueLinkUseCase,
    private readonly getIssue: GetIssueUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpLinkIssuesDto;
  }): Promise<Result<McpLinkResultDto>> {
    // A friendly word ("blocks", "blocked-by") maps onto a stored RelationType;
    // an unknown one fails listing the valid words rather than guessing.
    const relationType = resolveRelationType(dto.type);
    if (!relationType) {
      // Parent/child isn't a link here — it's the child's `parentId`. Say so, or
      // the caller just retries the same word against the list of choices. Which
      // end is the child depends on the word: `parent-of` points the other way
      // from `sub-issue-of`.
      const role = hierarchyRole(dto.type);
      if (role) {
        const [child, parent] = role === 'parent' ? [dto.to, dto.from] : [dto.from, dto.to];
        return Result.fail(
          `Parent/child is not a link — set it on the child instead: ` +
            `update_issue { issue: "${child}", parent: "${parent}" } ` +
            `(an issue has exactly one parent; "" detaches).`,
        );
      }
      return Result.fail(didYouMean('relation type', dto.type, RELATION_TYPE_CHOICES));
    }

    // Both ends resolve through GetIssueUseCase, which enforces personal-task
    // privacy — so a key can only link issues it may actually see, and can't reach
    // (or later read back via list_links) another user's private task by ref.
    const actorUser = await this.users.findById(actor.userId);
    const { isAdmin } = await actorRoleOf(this.permissions, actor);
    const fromR = await this.getIssue.execute({
      id: dto.from,
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      isAdmin,
      // Narrowed to what the key's owner may read, like `POST /issue-links`
      // now is: linking to a hidden bug both wrote into it and, by succeeding,
      // confirmed the ref — and the history row carried its title.
      readableKinds: await actorReadableKinds(this.permissions, actor),
    });
    if (fromR.isFailure) return Result.fail(`Issue "${dto.from}" not found`);
    const { issue: from } = fromR.getValue();
    const toR = await this.getIssue.execute({
      id: dto.to,
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      isAdmin,
      // Narrowed to what the key's owner may read, like `POST /issue-links`
      // now is: linking to a hidden bug both wrote into it and, by succeeding,
      // confirmed the ref — and the history row carried its title.
      readableKinds: await actorReadableKinds(this.permissions, actor),
    });
    if (toR.isFailure) return Result.fail(`Issue "${dto.to}" not found`);
    const { issue: to } = toR.getValue();

    const issueType = from.kind === IssueKind.BUG ? LinkIssueKind.Bug : LinkIssueKind.Task;
    const result = await this.createLink.execute({
      tenantId: actor.tenantId,
      createdBy: actor.userId,
      issueType,
      sourceId: from.id.toString(),
      targetId: to.id.toString(),
      relationType,
    });
    if (result.isFailure) return Result.fail(result.error as string);

    const contextLabel = `${from.shortId} ${relationLabel(relationType)} ${to.shortId}`;
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.LINK_ISSUES,
      entity: McpEntity.LINK,
      entityId: from.id.toString(),
      entityRef: from.shortId,
      entityTitle: from.title,
      contextLabel,
      link: issueLink(from.shortId || from.id.toString()),
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok({
      fromShortId: from.shortId,
      toShortId: to.shortId,
      relationType,
    });
  }
}

@Injectable()
export class McpListLinksUseCase
  implements IUsecaseExecute<{ actor: McpActor; dto: McpListLinksDto }, Result<McpIssueLinkDto[]>>
{
  constructor(
    private readonly getIssue: GetIssueUseCase,
    private readonly getLinks: GetIssueLinksUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpListLinksDto;
  }): Promise<Result<McpIssueLinkDto[]>> {
    const { isAdmin } = await actorRoleOf(this.permissions, actor);
    const readableKinds = await actorReadableKinds(this.permissions, actor);

    // Resolve the ref *and* confirm the key may see this issue in one step —
    // GetIssueUseCase enforces tenant + personal-task privacy, so a ref the actor
    // can't read comes back "not found" rather than leaking its relations.
    const found = await this.getIssue.execute({
      id: dto.issue,
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      isAdmin,
      // Narrowed to the kinds this owner may read, the way `issues.controller.ts`
      // narrows a JWT caller (Task 11b). The gate admits a holder of *either* issue
      // read; this decides which rows they get, so a bug-only key cannot open a task.
      readableKinds,
    });
    if (found.isFailure) return Result.fail(found.error as string);

    const links = (
      await this.getLinks.execute({
        tenantId: actor.tenantId,
        issueId: found.getValue().issue.id.toString(),
        // Same narrowing as the read above (Task 11b).
        readableKinds,
      })
    ).getValue();

    return Result.ok(
      links.map((l) => ({
        id: l.id,
        relationType: l.relationType,
        targetShortId: l.targetShortId,
        targetTitle: l.targetTitle,
        targetStatus: l.targetStatus,
      })),
    );
  }
}

@Injectable()
export class McpUnlinkIssuesUseCase
  implements
    IUsecaseExecute<{ actor: McpActor; dto: McpUnlinkIssuesDto }, Result<McpUnlinkResultDto>>
{
  constructor(
    private readonly deleteLink: DeleteIssueLinkUseCase,
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
  ) {}

  async execute({
    actor,
    dto,
  }: {
    actor: McpActor;
    dto: McpUnlinkIssuesDto;
  }): Promise<Result<McpUnlinkResultDto>> {
    // The link id is opaque and tenant-scoped; the delete use-case fails "Relation
    // not found" if it's unknown or belongs to another tenant.
    const result = await this.deleteLink.execute({ tenantId: actor.tenantId, id: dto.link });
    if (result.isFailure) return Result.fail(result.error as string);

    const actorUser = await this.users.findById(actor.userId);
    const event = McpEventEntity.create({
      tenantId: actor.tenantId,
      keyId: actor.keyId,
      keyName: actor.keyName,
      userId: actor.userId,
      userName: actorUser?.name ?? actor.keyName,
      clientName: actor.clientName,
      tool: McpTool.UNLINK_ISSUES,
      entity: McpEntity.LINK,
      entityId: dto.link,
      entityTitle: '',
      contextLabel: '',
    });
    if (event.isSuccess) await this.events.append(event.getValue());

    return Result.ok({ linkId: dto.link });
  }
}

@Injectable()
export class GetMcpEventsUseCase
  implements
    IUsecaseExecute<
      { tenantId: string; userId: string; query: PaginationDto },
      Result<McpEventPaginationResponse>
    >
{
  constructor(
    @Inject(IMcpEventRepository) private readonly events: IMcpEventRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
    @Inject(IIssueRepository) private readonly issues: IIssueRepository,
  ) {}

  async execute({
    tenantId,
    userId,
    query,
  }: {
    tenantId: string;
    userId: string;
    query: PaginationDto;
  }): Promise<Result<McpEventPaginationResponse>> {
    // `access.audit.all` sees the whole workspace's history; everyone else
    // sees only events attributed to their own account, matching the API-key
    // scoping in `api-key.use-cases.ts`. Deliberately not `MCP_READ`, which
    // product and developer also hold.
    const auditAll = await this.permissions.can(tenantId, userId, Permission.ACCESS_AUDIT_ALL);
    const page = await this.events.findByTenant(tenantId, query, auditAll ? undefined : userId);
    const readable = readableIssueKinds(await this.permissions.permissionsFor(tenantId, userId));
    if (readable.length === ALL_ISSUE_KINDS.length) return Result.ok(page);
    return Result.ok({ ...page, data: await this.redactUnreadable(tenantId, page.data, readable) });
  }

  /**
   * History rows outlive the access that produced them: an event names the
   * issue it touched (title, a "QC-5 relates to ENG-1" label, a link), and a
   * reader who can't see that issue's kind — someone whose role lost bug
   * access, or an auditor scoped to tasks — still got the title (QA 18/10, R6).
   * Such rows stay in the list, so the page and its count stay honest, but say
   * nothing about the hidden issue.
   */
  private async redactUnreadable(
    tenantId: string,
    events: McpEventEntity[],
    readable: readonly IssueKind[],
  ): Promise<McpEventEntity[]> {
    const issueish = new Set<McpEntity>([McpEntity.TASK, McpEntity.BUG, McpEntity.COMMENT, McpEntity.LINK]);
    const kindOf = new Map<string, string | null>();
    const lookup = async (ref: string) => {
      if (!kindOf.has(ref)) kindOf.set(ref, (await this.issues.findByRef(tenantId, ref))?.kind ?? null);
      return kindOf.get(ref);
    };
    const out: McpEventEntity[] = [];
    for (const event of events) {
      if (!issueish.has(event.entity)) {
        out.push(event);
        continue;
      }
      const refs = new Set([event.entityRef, ...(event.contextLabel.match(ISSUE_REF_PATTERN) ?? [])]);
      let hidden = event.entity === McpEntity.BUG ? !readable.includes(IssueKind.BUG) : false;
      for (const ref of refs) {
        if (!ref || hidden) continue;
        const kind = await lookup(ref);
        if (kind !== null && kind !== undefined && !mayReadIssueOfKind(readable, kind)) hidden = true;
      }
      out.push(hidden ? redactedEvent(event) : event);
    }
    return out;
  }
}

/** Issue refs as they appear in an event's context label (`QC-5`, `ENG-12`). */
const ISSUE_REF_PATTERN = /\b[A-Z][A-Z0-9]*-[0-9A-Z]+\b/g;

/** The same row, minus everything that names the hidden issue. */
function redactedEvent(event: McpEventEntity): McpEventEntity {
  return McpEventEntity.create(
    {
      tenantId: event.tenantId,
      keyId: event.keyId,
      keyName: event.keyName,
      userId: event.userId,
      userName: event.userName,
      clientName: event.clientName,
      tool: event.tool,
      entity: event.entity,
      entityId: event.entityId,
      entityRef: '',
      entityTitle: '',
      contextLabel: '',
      link: '',
      createdAt: event.createdAt,
    },
    event.id,
  ).getValue();
}

/** One comment for a listing/detail reply — the whole body, as readable text. */
function toCommentDto(comment: CommentEntity): McpCommentDto {
  return {
    id: comment.id.toString(),
    authorName: comment.authorName,
    body: readableText(comment.body),
    images: comment.images ?? [],
    parentId: comment.parentId,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
  };
}

/** The reply add_comment/update_comment return — the comment plus its issue link. */
function toCommentResult(comment: CommentEntity, issue: IssueEntity): McpCommentResultDto {
  return {
    id: comment.id.toString(),
    issueId: issue.id.toString(),
    issueShortId: issue.shortId,
    authorName: comment.authorName,
    body: readableText(comment.body),
    parentId: comment.parentId,
    link: issueLink(issue.shortId || issue.id.toString()),
  };
}

/**
 * One history row for a comment action. The entity is COMMENT; `entityId` is the
 * comment, while the ref/title/context point at the issue it lives on so the row
 * links somewhere clickable (a comment has no page of its own).
 */
async function logCommentEvent(
  events: IMcpEventRepository,
  users: IUserRepository,
  actor: McpActor,
  tool: McpTool,
  commentId: string,
  issue: IssueEntity,
): Promise<void> {
  const actorUser = await users.findById(actor.userId);
  const event = McpEventEntity.create({
    tenantId: actor.tenantId,
    keyId: actor.keyId,
    keyName: actor.keyName,
    userId: actor.userId,
    userName: actorUser?.name ?? actor.keyName,
    clientName: actor.clientName,
    tool,
    entity: McpEntity.COMMENT,
    entityId: commentId,
    entityRef: issue.shortId,
    entityTitle: issue.title,
    contextLabel: issue.shortId,
    link: issueLink(issue.shortId || issue.id.toString()),
  });
  if (event.isSuccess) await events.append(event.getValue());
}

/** The reply add/update_backlog_item_comment return — the comment plus its item link. */
function toBacklogCommentResult(
  comment: CommentEntity,
  roadmap: RoadmapEntity,
  item: RoadmapItemData,
): McpBacklogItemCommentResultDto {
  return {
    id: comment.id.toString(),
    itemId: item.id,
    itemShortId: item.shortId ?? '',
    authorName: comment.authorName,
    body: readableText(comment.body),
    parentId: comment.parentId,
    link: backlogItemLink(roadmap.id.toString(), item.shortId || item.id),
  };
}

/** {@link logCommentEvent}, for a comment on a backlog item: the row points at the item. */
async function logBacklogCommentEvent(
  events: IMcpEventRepository,
  actorUser: UserEntity | null,
  actor: McpActor,
  tool: McpTool,
  commentId: string,
  roadmap: RoadmapEntity,
  item: RoadmapItemData,
): Promise<void> {
  const event = McpEventEntity.create({
    tenantId: actor.tenantId,
    keyId: actor.keyId,
    keyName: actor.keyName,
    userId: actor.userId,
    userName: actorUser?.name ?? actor.keyName,
    clientName: actor.clientName,
    tool,
    entity: McpEntity.COMMENT,
    entityId: commentId,
    entityRef: item.shortId ?? '',
    entityTitle: item.title,
    contextLabel: roadmap.title,
    link: backlogItemLink(roadmap.id.toString(), item.shortId || item.id),
  });
  if (event.isSuccess) await events.append(event.getValue());
}

/** One issue shape for every MCP reply — create and search read the same. */
function toIssueResponse(issue: IssueEntity, teamName: string): McpIssueResponseDto {
  return {
    id: issue.id.toString(),
    kind: issue.kind,
    shortId: issue.shortId,
    title: issue.title,
    status: issue.status,
    teamId: issue.teamId,
    teamName,
    assigneeNames: issue.assignees.map((a) => a.name),
    severity: issue.severity ?? '',
    estimate: issue.estimate ?? 0,
    startDate: issue.startDate ?? '',
    endDate: issue.endDate ?? '',
    link: issueLink(issue.shortId || issue.id.toString()),
    updatedAt: issue.updatedAt,
  };
}
