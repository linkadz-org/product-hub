/**
 * Task 12 — kind-aware issue reads.
 *
 * A custom role may hold `issue.read.task` without `issue.read.bug` (the Roles
 * page makes exactly that role buildable). Two rules follow, and this file is
 * their net:
 *
 * 1. **The list narrows, it does not refuse.** `GET /issues` rewrites
 *    `query.kind` to the subset the caller may read, pushed into the Mongo
 *    filter so `total` never counts rows the caller cannot open.
 * 2. **The detail route 404s, it does not 403.** A 403 confirms the issue
 *    exists; a caller who may not read bugs must not be able to discover that
 *    BUG-1 exists by watching the status code change.
 */
import { Permission, JwtPayload, Role } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException } from '@core/exceptions';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetIssueUseCase } from '@application/issues/use-cases/get-issue.use-case';
import { GetIssuesUseCase } from '@application/issues/use-cases/get-issues.use-case';
import { QueryIssueDto } from '@application/issues/dtos/query-issue.dto';
import { IssuesController } from './issues.controller';

const TENANT = 't1';
const ME = 'user-me';

/** A real resolver over a hand-built custom role holding exactly `perms`. */
function resolverWith(...perms: Permission[]): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => 'custom' } as never,
    { findByKey: async () => ({ key: 'custom', permissions: perms }) } as never,
  );
}

function auth(): JwtPayload {
  return { tenantId: TENANT, userId: ME, name: 'Me', role: 'custom' as Role } as JwtPayload;
}

function issueOf(kind: IssueKind): IssueEntity {
  const created = IssueEntity.create({
    kind,
    tenantId: TENANT,
    teamId: 'team-1',
    title: kind === IssueKind.BUG ? 'A bug' : 'A task',
    createdBy: 'user-other',
    shortId: kind === IssueKind.BUG ? 'BUG-1' : 'TSK-1',
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

/** Records the query the repository was actually asked for. */
function listRepo(seen: { query?: QueryIssueDto }) {
  return {
    // Every page read now also tallies sub-tasks; nothing here has children.
    childRollups: async () => ({}),
    findByTenant: async (_tenantId: string, query: QueryIssueDto) => {
      seen.query = query;
      return { data: [], total: 7, page: 1, limit: 20 };
    },
  };
}

function controller(opts: {
  issue?: IssueEntity;
  seen?: { query?: QueryIssueDto };
  perms: Permission[];
}): IssuesController {
  const repo = {
    findByRef: async () => opts.issue ?? null,
    ...listRepo(opts.seen ?? {}),
  };
  return new IssuesController(
    null as never,
    new GetIssuesUseCase(repo as never, { findById: async () => null } as never, {
      ensureCyclesCurrent: async () => undefined,
      resolveCycleFilter: async (_t: unknown, v: string) => v,
    } as never),
    new GetIssueUseCase(repo as never),
    null as never,
    null as never,
    null as never,
    resolverWith(...opts.perms),
    null as never, // getStability — not on the paths these rows drive
  );
}

describe('kind-aware issue reads', () => {
  describe('GET /issues/:id — 404, never 403', () => {
    it('hides a bug from a task-only reader as "not found"', async () => {
      const c = controller({ issue: issueOf(IssueKind.BUG), perms: [Permission.ISSUE_READ_TASK] });
      await expect(c.findOne(auth(), 'BUG-1')).rejects.toBeInstanceOf(EntityNotFoundException);
    });

    it('hides a task from a bug-only reader as "not found"', async () => {
      const c = controller({ issue: issueOf(IssueKind.TASK), perms: [Permission.ISSUE_READ_BUG] });
      await expect(c.findOne(auth(), 'TSK-1')).rejects.toBeInstanceOf(EntityNotFoundException);
    });

    it('serves the kind the caller may read', async () => {
      const c = controller({ issue: issueOf(IssueKind.BUG), perms: [Permission.ISSUE_READ_BUG] });
      await expect(c.findOne(auth(), 'BUG-1')).resolves.toMatchObject({ kind: IssueKind.BUG });
    });
  });

  describe('GET /issues — narrows the query, never refuses', () => {
    it('filters an unasked list down to the readable kinds', async () => {
      const seen: { query?: QueryIssueDto } = {};
      const c = controller({ seen, perms: [Permission.ISSUE_READ_TASK] });
      await c.list(auth(), new QueryIssueDto());
      expect(seen.query?.kind).toEqual([IssueKind.TASK]);
    });

    it('intersects an explicit kind filter with what the caller may read', async () => {
      const seen: { query?: QueryIssueDto } = {};
      const c = controller({ seen, perms: [Permission.ISSUE_READ_TASK] });
      const q = Object.assign(new QueryIssueDto(), { kind: [IssueKind.TASK, IssueKind.BUG] });
      await c.list(auth(), q);
      expect(seen.query?.kind).toEqual([IssueKind.TASK]);
    });

    it('returns an empty page — never an unfiltered one — when the asked kind is unreadable', async () => {
      const seen: { query?: QueryIssueDto } = {};
      const c = controller({ seen, perms: [Permission.ISSUE_READ_TASK] });
      const q = Object.assign(new QueryIssueDto(), { kind: [IssueKind.BUG] });
      const res = await c.list(auth(), q);
      expect(seen.query).toBeUndefined(); // the repository is never asked
      expect(res.items).toEqual([]);
      expect(res.total).toBe(0);
    });

    it('leaves both kinds in place for a caller holding both', async () => {
      const seen: { query?: QueryIssueDto } = {};
      const c = controller({
        seen,
        perms: [Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG],
      });
      await c.list(auth(), new QueryIssueDto());
      expect(seen.query?.kind).toEqual([IssueKind.TASK, IssueKind.BUG]);
    });
  });
});
