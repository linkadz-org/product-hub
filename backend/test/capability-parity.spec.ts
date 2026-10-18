/**
 * Gate 3 — the **sub-route** capability-parity test.
 *
 * Gates 1 and 2 (`permissions-parity.spec.ts`, `permissions-parity.e2e-spec.ts`)
 * stop at "403 or not 403": they prove the *route* admits the same roles it
 * always did. They say nothing about what happens once the handler is running
 * and branches on `auth.role` a second time — `role === Role.ADMIN`,
 * `isAdmin`, `canDeleteBug`, `canMutateSavedView`. Nineteen such backend sites
 * exist (7 comment-moderation + 12 assorted), and **all nineteen could be
 * changed wrongly with both existing gates staying green.** This file is the
 * missing net.
 *
 * ## How to read it
 *
 * One row per *capability* (a thing a person can or cannot do below the route
 * gate) x each of the five seeded roles. `expect` is **frozen from `e162e97`**,
 * the commit immediately before Part 1's work — read with
 * `git show e162e97:<path>` and recorded in each row's `frozenFrom`. It is
 * deliberately NOT derived from today's code; a harness that reads the current
 * condition and asserts the current condition passes unconditionally and
 * protects nothing.
 *
 * `run(role)` is the *actual* side: it exercises the live production code —
 * the real use-case (and, where the role→flag mapping lives in a controller,
 * the real controller too) against stubbed repositories — and reports
 * `'allow'` or `'deny'` from the **outcome**: did it fail, did it throw, or
 * what shape did the filtered result have. No internals are inspected, so a
 * refactor that preserves behaviour keeps this green while any change of
 * behaviour turns it red.
 *
 * ## Verified against `e162e97`
 *
 * Every one of the nineteen conditions is **byte-identical** between `e162e97`
 * and this branch's HEAD (`git diff e162e97 HEAD` over the six files touches
 * only `@Roles`→`@Requires` decorators, one import line, and one `as Role`
 * cast in `roleOf`). So the frozen expectations and today's behaviour agree —
 * which is the whole point of Part 1, and the baseline Part 2 must not move.
 *
 * No database, no HTTP, no Nest DI container: every subject is constructed by
 * hand with `new`, and every repository is a literal object.
 */
import { Role, JwtPayload } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';

import { CommentEntity } from '@application/activity/domain/entities/comment.entity';
import {
  UpdateIssueCommentUseCase,
  DeleteIssueCommentUseCase,
  UpdateDocCommentUseCase,
  ResolveDocCommentUseCase,
  DeleteDocCommentUseCase,
  UpdateRoadmapItemCommentUseCase,
  DeleteRoadmapItemCommentUseCase,
} from '@application/activity/use-cases';

import { ApiKeyEntity } from '@application/api-keys/domain/api-key.entity';
import {
  GetApiKeysUseCase,
  RevokeApiKeyUseCase,
} from '@application/api-keys/use-cases/api-key.use-cases';

import { canMutateSavedView } from '@application/saved-views/use-cases/saved-view.use-cases';

import { UserEntity } from '@application/users/domain/entities/user.entity';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetIssueUseCase } from '@application/issues/use-cases/get-issue.use-case';
import { UpdateIssueUseCase } from '@application/issues/use-cases/update-issue.use-case';
import { SetIssueStatusUseCase } from '@application/issues/use-cases/set-issue-status.use-case';
import { DeleteIssueUseCase } from '@application/issues/use-cases/delete-issue.use-case';
import { IssuesController } from '../src/presentation/issues/issues.controller';
import { GetIssueCommentsUseCase } from '@application/activity/use-cases';
import { GetIssueLinksUseCase } from '@application/issue-links/use-cases';
import { ToggleReactionUseCase } from '@application/reactions/use-cases';
import { AddFavouriteUseCase } from '@application/favourites/use-cases';
import { FavouriteKind } from '@application/favourites/domain/favourite-kind.enum';
import { FavouritesController } from '../src/presentation/favourites/favourites.controller';
import { GetCodeLinksUseCase } from '@application/integrations/use-cases';
import { CodeLinksController } from '../src/presentation/integrations/code-links.controller';
import { IssueActivityController } from '../src/presentation/activity/issue-activity.controller';
import { IssueLinksController } from '../src/presentation/issue-links/issue-links.controller';
import { ReactionsController } from '../src/presentation/reactions/reactions.controller';

import { GetActivityUseCase } from '@application/audit-log/use-cases';
import { AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { ActivityLogController } from '../src/presentation/activity-log/activity-log.controller';

import {
  GetMcpEventsUseCase,
  McpGetIssueUseCase,
  McpDeleteIssueUseCase,
  McpUpdateIssueUseCase,
  McpSetStatusUseCase,
} from '@application/mcp/use-cases';

type RoleKey = 'admin' | 'product' | 'tester' | 'developer' | 'guest';
type Verdict = 'allow' | 'deny';

const ROLE_KEYS: RoleKey[] = ['admin', 'product', 'tester', 'developer', 'guest'];

/** Only the seeded `admin` role could do it at `e162e97`. */
const ADMIN_ONLY: Record<RoleKey, Verdict> = {
  admin: 'allow',
  product: 'deny',
  tester: 'deny',
  developer: 'deny',
  guest: 'deny',
};

/** Everybody — an ungated capability at `e162e97`. */
const ALL_ROLES: Record<RoleKey, Verdict> = {
  admin: 'allow',
  product: 'allow',
  tester: 'allow',
  developer: 'allow',
  guest: 'allow',
};

/** `admin` or `product` — the classic "manage delivery" pair. */
const ADMIN_AND_PRODUCT: Record<RoleKey, Verdict> = {
  admin: 'allow',
  product: 'allow',
  tester: 'deny',
  developer: 'deny',
  guest: 'deny',
};

interface Capability {
  /** Stable id, used in the test name. */
  id: string;
  /** What a person can or cannot do, in their words. */
  name: string;
  /** Where this expectation was read, at `e162e97`. */
  frozenFrom: string;
  expect: Record<RoleKey, Verdict>;
  run: (role: RoleKey) => Promise<Verdict> | Verdict;
}

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const TENANT = 't1';
/** The caller in every scenario. Never the author, never the owner. */
const ME = 'user-me';
/** Somebody else — the author / owner / key creator the caller is reaching for. */
const OTHER = 'user-other';

function ok<T>(value: T) {
  return { isSuccess: true, isFailure: false, getValue: () => value, error: undefined };
}

/** A comment written by OTHER on the given subject. */
function commentByOther(subject: {
  issueId?: string;
  roadmapItemId?: string;
  docPageId?: string;
}): CommentEntity {
  const created = CommentEntity.create({
    tenantId: TENANT,
    authorId: OTHER,
    authorName: 'Other Person',
    body: 'their words',
    ...subject,
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

/**
 * The comment-moderation use-cases (category A) now take a required
 * `PermissionResolver` — they ask the database what the caller may do instead
 * of reading the JWT's role string. The subject still has to be exercised for
 * a *role*, so this builds a real resolver over the **seeded** role catalogue
 * (`DEFAULT_ROLES`, exactly what a fresh tenant is provisioned with): the
 * caller holds `role`, and that role's permissions are the real ones. Stubbing
 * `can()` with a hand-written boolean would assert only that the use case
 * calls something; resolving through the seeded roles is what keeps this row
 * an honest check that the *outcome* frozen at `e162e97` still holds.
 */
function resolverFor(role: RoleKey): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => role } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? null,
    } as never,
  );
}

/** A comment repository that knows exactly one comment. */
function commentRepo(comment: CommentEntity) {
  return {
    findById: async () => comment,
    findByDocPage: async () => [comment],
    update: async () => undefined,
    delete: async () => undefined,
  };
}

/** A *personal* task privately owned by OTHER. */
function personalTaskOfOther(): IssueEntity {
  const created = IssueEntity.create({
    kind: IssueKind.TASK,
    tenantId: TENANT,
    ownerId: OTHER,
    title: 'Their private task',
    createdBy: OTHER,
    shortId: 'TSK-1',
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

/** An ordinary team bug — visible to everyone, but delete is gated. */
function teamBug(): IssueEntity {
  const created = IssueEntity.create({
    kind: IssueKind.BUG,
    tenantId: TENANT,
    teamId: 'team-1',
    title: 'A bug anyone can see',
    createdBy: OTHER,
    shortId: 'BUG-1',
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

function issueRepo(issue: IssueEntity) {
  return {
    findById: async () => issue,
    findByRef: async () => issue,
    // Every issue read now also tallies sub-tasks; this one has none.
    childRollups: async () => ({}),
    findChildren: async () => [],
    countChildren: async () => 0,
    update: async () => undefined,
    delete: async () => undefined,
  };
}

/** `RecordActivityUseCase` stand-in — history writing is not under test. */
const noopActivity = { execute: async () => ok(undefined) };

function userWithRole(role: RoleKey): UserEntity {
  const created = UserEntity.create({
    tenantId: TENANT,
    email: `${role}@example.com`,
    name: `${role} person`,
    passwordHash: 'x',
    role,
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

function authAs(role: RoleKey): JwtPayload {
  return { tenantId: TENANT, userId: ME, name: 'Me', role: role as Role } as JwtPayload;
}

/** Ran the controller method: `allow` unless it threw (every one of these
 *  controllers converts the use-case's refusal into `EntityNotFoundException`). */
async function didNotThrow(fn: () => Promise<unknown>): Promise<Verdict> {
  try {
    await fn();
    return 'allow';
  } catch {
    return 'deny';
  }
}

/**
 * A `FavouritesController` whose four stores each hold exactly one thing: the
 * team bug, one doc, and one item on one roadmap. Pinning any of them now
 * needs the entity's own read permission, resolved through the seeded roles.
 */
function favouritesControllerFor(role: RoleKey): FavouritesController {
  const user = {
    tenantId: TENANT,
    favourites: [] as unknown[],
    addFavourite(ref: unknown) {
      this.favourites.push(ref);
    },
  };
  const add = new AddFavouriteUseCase(
    { findById: async () => user, update: async () => undefined } as never,
    issueRepo(teamBug()) as never,
    {
      findById: async () => ({
        id: { toString: () => 'rm-1' },
        tenantId: TENANT,
        items: [{ id: 'item-1', title: 'An item' }],
      }),
    } as never,
    {
      findByIdOrRef: async () => ({ id: { toString: () => 'doc-1' }, title: 'A doc' }),
    } as never,
  );
  return new FavouritesController(null as never, add, null as never, resolverFor(role));
}

/** Builds an `IssuesController` over the real use-cases and a one-issue repo.
 *  The controller now resolves `issue.personal.any` / `issue.delete.bug`
 *  itself, so it takes a real `PermissionResolver` over the seeded roles. */
function issuesControllerFor(issue: IssueEntity, role: RoleKey): IssuesController {
  const repo = issueRepo(issue);
  return new IssuesController(
    null as never, // createIssue — not exercised here
    null as never, // getIssues — not exercised here
    new GetIssueUseCase(repo as never),
    new UpdateIssueUseCase(
      repo as never,
      { findById: async () => null, findByTenant: async () => [] } as never,
      { findById: async () => null } as never,
      noopActivity as never,
    ),
    new SetIssueStatusUseCase(repo as never, noopActivity as never),
    new DeleteIssueUseCase(repo as never, noopActivity as never),
    resolverFor(role),
    null as never, // getStability — not exercised here
  );
}

/** The MCP actor every category-E row acts as: a read-write key owned by ME. */
function mcpActor() {
  return {
    tenantId: TENANT,
    keyId: 'k1',
    keyName: 'bot',
    userId: ME,
    scope: 'read-write' as never,
    clientName: 'test',
  };
}

/** `update_issue` over the real write use-case and a one-bug repo. */
function mcpUpdateFor(role: RoleKey): McpUpdateIssueUseCase {
  const repo = issueRepo(teamBug());
  return new McpUpdateIssueUseCase(
    new UpdateIssueUseCase(
      repo as never,
      { findById: async () => null, findByTenant: async () => [] } as never,
      { findById: async () => null } as never,
      noopActivity as never,
    ),
    { execute: async () => ok([]) } as never,
    { execute: async () => ok([]) } as never,
    repo as never,
    { findById: async () => userWithRole(role) } as never,
    { append: async () => undefined } as never,
    resolverFor(role),
  );
}

/** `set_issue_status` over the real write use-case and a one-bug repo. */
function mcpStatusFor(role: RoleKey): McpSetStatusUseCase {
  const repo = issueRepo(teamBug());
  return new McpSetStatusUseCase(
    new SetIssueStatusUseCase(repo as never, noopActivity as never),
    { execute: async () => ok([]) } as never,
    repo as never,
    { findById: async () => userWithRole(role) } as never,
    { append: async () => undefined } as never,
    resolverFor(role),
  );
}

// ---------------------------------------------------------------------------
// The table. 19 backend capabilities; the 20th site in the analysis is the
// frontend `auth.tsx` gate, which later tasks own.
// ---------------------------------------------------------------------------

export const CAPABILITIES: Capability[] = [
  // --- Category A: comment moderation (7 sites, one condition, three files) ---
  {
    id: 'A1',
    name: "edit someone else's issue comment",
    frozenFrom:
      'e162e97 issue-comment.use-cases.ts:155 — ' +
      '`comment.authorId !== userId && role !== Role.ADMIN && role !== Role.PRODUCT` → COMMENT_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new UpdateIssueCommentUseCase(
        commentRepo(commentByOther({ issueId: 'i1' })) as never,
        resolverFor(role),
        { findById: async () => ({ tenantId: TENANT, kind: 'task' }) } as never,
      );
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited by me' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'A2',
    name: "delete someone else's issue comment",
    frozenFrom: 'e162e97 issue-comment.use-cases.ts:188 — same condition → COMMENT_DELETE_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new DeleteIssueCommentUseCase(
        commentRepo(commentByOther({ issueId: 'i1' })) as never,
        resolverFor(role),
        { findById: async () => ({ tenantId: TENANT, kind: 'task' }) } as never,
      );
      const r = await uc.execute({
        tenantId: TENANT,
        issueId: 'i1',
        commentId: 'c1',
        userId: ME,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'A3',
    name: "edit someone else's doc-page comment",
    frozenFrom: 'e162e97 doc-comment.use-cases.ts:188 — same condition → COMMENT_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new UpdateDocCommentUseCase(
        commentRepo(commentByOther({ docPageId: 'p1' })) as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        tenantId: TENANT,
        pageId: 'p1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited by me' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'A4',
    name: "resolve a doc thread whose root isn't yours",
    frozenFrom:
      'e162e97 doc-comment.use-cases.ts:236 — ' +
      '`root.authorId !== userId && role !== Role.ADMIN && role !== Role.PRODUCT` → COMMENT_RESOLVE_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new ResolveDocCommentUseCase(
        commentRepo(commentByOther({ docPageId: 'p1' })) as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        tenantId: TENANT,
        pageId: 'p1',
        commentId: 'c1',
        userId: ME,
        userName: 'Me',
        resolved: true,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'A5',
    name: "delete someone else's doc-page comment",
    frozenFrom: 'e162e97 doc-comment.use-cases.ts:268 — same condition → COMMENT_DELETE_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new DeleteDocCommentUseCase(
        commentRepo(commentByOther({ docPageId: 'p1' })) as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        tenantId: TENANT,
        pageId: 'p1',
        commentId: 'c1',
        userId: ME,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'A6',
    name: "edit someone else's roadmap-item comment",
    frozenFrom:
      'e162e97 roadmap-item-comment.use-cases.ts:141 — same condition → COMMENT_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new UpdateRoadmapItemCommentUseCase(
        commentRepo(commentByOther({ roadmapItemId: 'ri1' })) as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        tenantId: TENANT,
        itemId: 'ri1',
        commentId: 'c1',
        userId: ME,
        dto: { body: 'edited by me' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'A7',
    name: "delete someone else's roadmap-item comment",
    frozenFrom:
      'e162e97 roadmap-item-comment.use-cases.ts:174 — same condition → COMMENT_DELETE_FORBIDDEN',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const uc = new DeleteRoadmapItemCommentUseCase(
        commentRepo(commentByOther({ roadmapItemId: 'ri1' })) as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        tenantId: TENANT,
        itemId: 'ri1',
        commentId: 'c1',
        userId: ME,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },

  // --- Category B ---
  {
    id: 'B1',
    name: "list the whole tenant's API keys (not just your own)",
    frozenFrom:
      'e162e97 api-key.use-cases.ts:68 — ' +
      '`role === Role.ADMIN ? keys : keys.filter(k => k.createdBy === userId)`',
    expect: ADMIN_ONLY,
    run: async (role) => {
      const mine = ApiKeyEntity.create({
        tenantId: TENANT,
        name: 'mine',
        keyHash: 'h-mine',
        prefix: 'pk_a',
        createdBy: ME,
      }).getValue();
      const theirs = ApiKeyEntity.create({
        tenantId: TENANT,
        name: 'theirs',
        keyHash: 'h-theirs',
        prefix: 'pk_b',
        createdBy: OTHER,
      }).getValue();
      const uc = new GetApiKeysUseCase(
        { findByTenant: async () => [mine, theirs] } as never,
        resolverFor(role),
      );
      const listed = (await uc.execute({ tenantId: TENANT, userId: ME })).getValue();
      // The outcome that matters: is anyone else's credential in the list?
      return listed.some((k) => k.createdBy === OTHER) ? 'allow' : 'deny';
    },
  },
  {
    id: 'B2',
    name: "revoke someone else's API key",
    frozenFrom:
      "e162e97 api-key.use-cases.ts:93 — " +
      "`role !== Role.ADMIN && key.createdBy !== userId` → Result.fail('API key not found')",
    expect: ADMIN_ONLY,
    run: async (role) => {
      const theirs = ApiKeyEntity.create({
        tenantId: TENANT,
        name: 'theirs',
        keyHash: 'h-theirs',
        prefix: 'pk_b',
        createdBy: OTHER,
      }).getValue();
      const uc = new RevokeApiKeyUseCase(
        {
          findById: async () => theirs,
          delete: async () => undefined,
        } as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        id: 'k1',
        tenantId: TENANT,
        userId: ME,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'B3',
    name: "read the whole workspace's MCP event history (not just your own)",
    frozenFrom:
      'e162e97 mcp.use-cases.ts:1713 (GetMcpEventsUseCase) — ' +
      '`const scopeUserId = role === Role.ADMIN ? undefined : userId`',
    expect: ADMIN_ONLY,
    run: async (role) => {
      let scoped: string | undefined = 'unset';
      const uc = new GetMcpEventsUseCase(
        {
          findByTenant: async (_t: string, _q: unknown, userId?: string) => {
            scoped = userId;
            return { data: [], total: 0, page: 1, limit: 50, totalPages: 0 };
          },
        } as never,
        resolverFor(role),
        { findByRef: async () => null } as never,
      );
      await uc.execute({
        tenantId: TENANT,
        userId: ME,
        query: { page: 1, limit: 50 } as never,
      });
      // Unscoped read = the whole workspace; scoped to ME = own history only.
      return scoped === undefined ? 'allow' : 'deny';
    },
  },
  {
    id: 'B4',
    name: "edit or delete a saved view you don't own",
    frozenFrom:
      'e162e97 saved-view.use-cases.ts:19 (canMutateSavedView) — ' +
      '`view.ownerId === actor.id || actor.role === Role.ADMIN`',
    expect: ADMIN_ONLY,
    run: async (role) =>
      canMutateSavedView(
        { ownerId: OTHER, shared: true },
        {
          id: ME,
          // The real resolver over the seeded catalogue — the same set the
          // controller hands the use-case in production.
          permissions: await resolverFor(role).permissionsFor(TENANT, ME),
        },
      )
        ? 'allow'
        : 'deny',
  },
  {
    id: 'B5',
    name: "see someone else's personal issue over MCP (roleOf → isAdmin)",
    frozenFrom:
      'e162e97 mcp.use-cases.ts:152 (`isAdmin: role === Role.ADMIN`), consumed at :422 ' +
      'by McpGetIssueUseCase → GetIssueUseCase → IssueEntity.isVisibleTo',
    expect: ADMIN_ONLY,
    run: async (role) => {
      const repo = issueRepo(personalTaskOfOther());
      const uc = new McpGetIssueUseCase(
        new GetIssueUseCase(repo as never),
        { execute: async () => ok({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }) } as never,
        { execute: async () => ok([]) } as never,
        { execute: async () => ok([]) } as never,
        { findById: async () => userWithRole(role) } as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        actor: {
          tenantId: TENANT,
          keyId: 'k1',
          keyName: 'bot',
          userId: ME,
          scope: 'read-write-delete' as never,
          clientName: 'test',
        },
        dto: { issue: 'TSK-1' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'B6',
    name: 'delete a bug over MCP (roleOf → canDeleteBug)',
    frozenFrom:
      'e162e97 mcp.use-cases.ts:153 (`canDeleteBug: role === Role.ADMIN || role === Role.PRODUCT`), ' +
      'consumed at :764/:810 by McpDeleteIssueUseCase → DeleteIssueUseCase',
    expect: ADMIN_AND_PRODUCT,
    run: async (role) => {
      const repo = issueRepo(teamBug());
      const uc = new McpDeleteIssueUseCase(
        new DeleteIssueUseCase(repo as never, noopActivity as never),
        { execute: async () => ok({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 }) } as never,
        repo as never,
        { findById: async () => userWithRole(role) } as never,
        { append: async () => undefined } as never,
        resolverFor(role),
      );
      const r = await uc.execute({
        actor: {
          tenantId: TENANT,
          keyId: 'k1',
          keyName: 'bot',
          userId: ME,
          scope: 'read-write-delete' as never,
          clientName: 'test',
        },
        dto: { issue: 'BUG-1' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'B7',
    name: "read someone else's personal issue (GET /issues/:id)",
    frozenFrom:
      'e162e97 issues.controller.ts:90 — `isAdmin: auth.role === Role.ADMIN` into GetIssueUseCase',
    expect: ADMIN_ONLY,
    run: (role) => {
      const c = issuesControllerFor(personalTaskOfOther(), role);
      return didNotThrow(() => c.findOne(authAs(role), 'TSK-1'));
    },
  },
  {
    id: 'B8',
    name: "edit someone else's personal issue (PATCH /issues/:id)",
    frozenFrom:
      'e162e97 issues.controller.ts:112 — `isAdmin: auth.role === Role.ADMIN` into UpdateIssueUseCase',
    expect: ADMIN_ONLY,
    run: (role) => {
      const c = issuesControllerFor(personalTaskOfOther(), role);
      return didNotThrow(() =>
        c.update(authAs(role), 'TSK-1', { title: 'renamed by me' } as never),
      );
    },
  },
  {
    id: 'B9',
    name: "move someone else's personal issue (PATCH /issues/:id/status)",
    frozenFrom:
      'e162e97 issues.controller.ts:132 — `isAdmin: auth.role === Role.ADMIN` into SetIssueStatusUseCase',
    expect: ADMIN_ONLY,
    run: (role) => {
      const c = issuesControllerFor(personalTaskOfOther(), role);
      return didNotThrow(() =>
        c.changeStatus(authAs(role), 'TSK-1', { status: 'done' } as never),
      );
    },
  },
  {
    id: 'B10',
    name: "delete someone else's personal issue (DELETE /issues/:id)",
    frozenFrom:
      'e162e97 issues.controller.ts:151 — `isAdmin: auth.role === Role.ADMIN` into DeleteIssueUseCase',
    expect: ADMIN_ONLY,
    run: (role) => {
      const c = issuesControllerFor(personalTaskOfOther(), role);
      return didNotThrow(() => c.remove(authAs(role), 'TSK-1'));
    },
  },
  {
    id: 'B11',
    name: 'delete an issue of kind BUG (DELETE /issues/:id)',
    frozenFrom:
      'e162e97 issues.controller.ts:154 — ' +
      '`canDeleteBug: auth.role === Role.ADMIN || auth.role === Role.PRODUCT`, ' +
      'enforced in delete-issue.use-case.ts (kind === BUG && !canDeleteBug → "Issue not found")',
    expect: ADMIN_AND_PRODUCT,
    run: (role) => {
      const c = issuesControllerFor(teamBug(), role);
      return didNotThrow(() => c.remove(authAs(role), 'BUG-1'));
    },
  },
  {
    id: 'B12',
    name: "read the change history of someone else's personal issue (GET /activity)",
    frozenFrom:
      'e162e97 activity-log.controller.ts:28 — `isAdmin: auth.role === Role.ADMIN` into ' +
      'GetActivityUseCase, reaching issue.isVisibleTo at get-activity.use-case.ts:89',
    expect: ADMIN_ONLY,
    run: (role) => {
      const issue = personalTaskOfOther();
      const getActivity = new GetActivityUseCase(
        {
          findByEntities: async () => ({ data: [], total: 0, page: 1, limit: 50, totalPages: 0 }),
        } as never,
        issueRepo(issue) as never,
        { findById: async () => null, findByLinkRef: async () => [] } as never,
        { findByItemId: async () => null } as never,
        { findById: async () => null } as never,
      );
      const c = new ActivityLogController(getActivity, resolverFor(role));
      return didNotThrow(() =>
        c.list(authAs(role), {
          entity: AuditEntity.ISSUE,
          entityId: 'i1',
          page: 1,
          limit: 50,
        } as never),
      );
    },
  },
  // ── Category C: the kind split below the route gate (Task 12) ──────────────
  // `GET /issues/:id`, an issue's comment thread, its relation list and a
  // reaction toggle now branch *below* the route gate on `issue.read.task` vs
  // `issue.read.bug` — a sub-route capability that did not exist at
  // `e162e97`, where all four routes were ungated and every role could read a
  // bug. All five seeded roles still hold both reads, so every cell here is
  // `allow`: these rows fail the moment a seed change (or a bug in the kind
  // check) takes a bug away from a role that could read one.
  {
    id: 'C1',
    name: 'read a bug (GET /issues/:id)',
    frozenFrom: 'e162e97 issues.controller.ts:88 — GET /issues/:id, ungated (@Roles absent)',
    expect: ALL_ROLES,
    run: (role) => {
      const c = issuesControllerFor(teamBug(), role);
      return didNotThrow(() => c.findOne(authAs(role), 'BUG-1'));
    },
  },
  {
    id: 'C2',
    name: "read a bug's comment thread (GET /issues/:issueId/comments)",
    frozenFrom:
      'e162e97 issue-activity.controller.ts:33 — GET /issues/:issueId/comments, ungated',
    expect: ALL_ROLES,
    run: (role) => {
      const c = new IssueActivityController(
        new GetIssueCommentsUseCase(
          { findByIssue: async () => [] } as never,
          issueRepo(teamBug()) as never,
        ),
        null as never,
        null as never,
        null as never,
        resolverFor(role),
      );
      return didNotThrow(() => c.list(authAs(role), 'BUG-1'));
    },
  },
  {
    id: 'C3',
    name: "read a bug's relations (GET /issue-links)",
    frozenFrom: 'e162e97 issue-links.controller.ts:24 — GET /issue-links, ungated',
    expect: ALL_ROLES,
    run: (role) => {
      const bug = teamBug();
      const c = new IssueLinksController(
        new GetIssueLinksUseCase(
          { findForIssue: async () => [] } as never,
          issueRepo(bug) as never,
        ),
        null as never,
        null as never,
        resolverFor(role),
      );
      return didNotThrow(() => c.list(authAs(role), { issueId: bug.id.toString() } as never));
    },
  },
  {
    id: 'C4',
    name: 'react to a bug (POST /reactions/toggle)',
    frozenFrom: 'e162e97 reactions.controller.ts:22 — POST /reactions/toggle, ungated',
    expect: ALL_ROLES,
    run: (role) => {
      const reactions = {
        findOne: async () => null,
        add: async () => undefined,
        removeById: async () => undefined,
        findByTarget: async () => [],
      };
      const c = new ReactionsController(
        null as never,
        new ToggleReactionUseCase(reactions as never, issueRepo(teamBug()) as never),
        resolverFor(role),
      );
      return didNotThrow(() =>
        c.toggle(authAs(role), { targetType: 'issue', targetId: 'BUG-1', emoji: '👍' } as never),
      );
    },
  },
  // ── Category D: reads below an @AuthenticatedOnly gate (Task 12 fixes) ────
  // Three more places that hand back something about an entity the caller may
  // not be allowed to read, all below a route gate that cannot express it.
  // `POST /favourites` snapshots the pinned entity's **title** into its answer
  // and checked no permission at all; `GET /code-links` returns branch names
  // and commit subjects that quote an issue's ref and title. As with category
  // C, all five seeded roles hold every read involved, so every cell is
  // `allow` — these rows go red the moment a seed change takes one away.
  {
    id: 'D1',
    name: 'pin a bug (POST /favourites)',
    frozenFrom: 'e162e97 favourites.controller.ts:31 — POST /favourites, ungated',
    expect: ALL_ROLES,
    run: (role) => {
      const c = favouritesControllerFor(role);
      return didNotThrow(() =>
        c.add(authAs(role), { kind: FavouriteKind.Issue, refId: 'BUG-1' } as never),
      );
    },
  },
  {
    id: 'D2',
    name: 'pin a doc (POST /favourites)',
    frozenFrom: 'e162e97 favourites.controller.ts:31 — POST /favourites, ungated',
    expect: ALL_ROLES,
    run: (role) => {
      const c = favouritesControllerFor(role);
      return didNotThrow(() =>
        c.add(authAs(role), { kind: FavouriteKind.Doc, refId: 'DOC-1' } as never),
      );
    },
  },
  {
    id: 'D3',
    name: 'pin a roadmap item (POST /favourites)',
    frozenFrom: 'e162e97 favourites.controller.ts:31 — POST /favourites, ungated',
    expect: ALL_ROLES,
    run: (role) => {
      const c = favouritesControllerFor(role);
      return didNotThrow(() =>
        c.add(authAs(role), {
          kind: FavouriteKind.RoadmapItem,
          refId: 'item-1',
          roadmapId: 'rm-1',
        } as never),
      );
    },
  },
  {
    id: 'D4',
    name: "read a bug's commits and pull requests (GET /code-links)",
    frozenFrom: 'e162e97 code-links.controller.ts:30 — GET /code-links, ungated',
    expect: ALL_ROLES,
    // A refusal here is an *empty list*, not a throw (the panel must never
    // 403), so the verdict reads the shape of the answer rather than whether
    // it threw.
    run: async (role) => {
      const bug = teamBug();
      const c = new CodeLinksController(
        new GetCodeLinksUseCase(
          { findForSubject: async () => [{ id: 'cl-1', sha: 'abcdef1234567' }] } as never,
          issueRepo(bug) as never,
        ),
        null as never,
        null as never,
        null as never,
        resolverFor(role),
      );
      const rows = await c.list(authAs(role), { subjectId: bug.id.toString() } as never);
      return rows.length > 0 ? 'allow' : 'deny';
    },
  },
  // ── Category E: the write routes on the split-read domain (Part 2 fix) ────
  // `issue.write` is one permission over two readable kinds, and all four of
  // these handlers answer with the issue itself. Every `UpdateIssueDto` field
  // is optional, so `PATCH /issues/:id` with an empty body mutated nothing
  // and still returned the complete `IssueResponseDto` — a full **read** of
  // any bug for a role holding `issue.write` without `issue.read.bug`. The
  // rule now enforced at all four: *a write gate on a split-read domain
  // implies the corresponding read gate.*
  //
  // As with categories C and D, all five seeded roles hold both issue reads,
  // so every cell is `allow`: these rows go red the moment a seed change — or
  // a bug in the new kind check — takes a bug away from a role that could
  // reach one. Guest's *route-level* refusal at `e162e97`
  // (`@Roles(ADMIN, TESTER, PRODUCT, DEVELOPER)`) is Gate 1's business; this
  // gate only ever exercises the handler, below the route.
  {
    id: 'E1',
    name: 'read a bug back through an empty-body PATCH /issues/:id',
    frozenFrom:
      'e162e97 issues.controller.ts:107 — PATCH /issues/:id, no kind branch below the ' +
      'route gate (the split into issue.read.task / issue.read.bug did not exist)',
    expect: ALL_ROLES,
    run: (role) => {
      const c = issuesControllerFor(teamBug(), role);
      return didNotThrow(() => c.update(authAs(role), 'BUG-1', {} as never));
    },
  },
  {
    id: 'E2',
    name: 'read a bug back through PATCH /issues/:id/status',
    frozenFrom:
      'e162e97 issues.controller.ts:127 — PATCH /issues/:id/status, no kind branch below ' +
      'the route gate',
    expect: ALL_ROLES,
    run: (role) => {
      const c = issuesControllerFor(teamBug(), role);
      return didNotThrow(() => c.changeStatus(authAs(role), 'BUG-1', { status: 'done' } as never));
    },
  },
  {
    id: 'E3',
    name: 'read a bug back through the MCP update_issue tool',
    frozenFrom:
      'e162e97 mcp.use-cases.ts:623 — McpUpdateIssueUseCase → UpdateIssueUseCase, no kind ' +
      'branch (MCP was gated on the key scope alone)',
    expect: ALL_ROLES,
    run: async (role) => {
      const r = await mcpUpdateFor(role).execute({
        actor: mcpActor(),
        dto: { issue: 'BUG-1' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
  {
    id: 'E4',
    name: 'read a bug back through the MCP set_issue_status tool',
    frozenFrom:
      'e162e97 mcp.use-cases.ts:704 — McpSetStatusUseCase → SetIssueStatusUseCase, no kind ' +
      'branch (MCP was gated on the key scope alone)',
    expect: ALL_ROLES,
    run: async (role) => {
      const r = await mcpStatusFor(role).execute({
        actor: mcpActor(),
        dto: { issue: 'BUG-1', status: 'done' } as never,
      });
      return r.isSuccess ? 'allow' : 'deny';
    },
  },
];

describe('Capability parity (Gate 3 — sub-route role branches, no DB, no HTTP)', () => {
  // 19 at Part 1, + the 4 kind-split branches Task 12 added below the route
  // gate (category C), + the 4 reads Task 12's fix round gated below an
  // `@AuthenticatedOnly` route (category D), + the 4 write routes on the
  // split-read domain that answered with the issue itself (category E). The
  // count is harness bookkeeping, not a frozen verdict: no row's `expect` or
  // `frozenFrom` has been touched — rows are only ever appended.
  it('covers all 31 backend sub-route capabilities, each with five role expectations', () => {
    expect(CAPABILITIES).toHaveLength(31);
    expect(new Set(CAPABILITIES.map((c) => c.id)).size).toBe(31);
    for (const c of CAPABILITIES) {
      expect(Object.keys(c.expect).sort()).toEqual([...ROLE_KEYS].sort());
    }
  });

  describe.each(CAPABILITIES)('$id — $name', (cap) => {
    it.each(ROLE_KEYS)('role %s → matches the verdict frozen from e162e97', async (role) => {
      const actual = await cap.run(role);
      expect({ role, verdict: actual }).toEqual({ role, verdict: cap.expect[role] });
    });
  });
});
