/**
 * The **write** routes on the split-read domain.
 *
 * `UpdateIssueDto` has no required field, so `PATCH /v1/issues/:id` with an
 * empty body mutates nothing and still answers with the complete
 * `IssueResponseDto` — title, description, severity, assignees, reporterName,
 * labelKeys, customFields, attachments. That made the write route a **full
 * read** of any bug for a role holding `issue.write` without
 * `issue.read.bug`; `PATCH /v1/issues/:id/status` has the same shape, as do
 * their two MCP twins.
 *
 * The rule these tests pin: **a write gate on a split-read domain implies the
 * corresponding read gate.** A caller who may not read the kind gets the same
 * `'Issue not found'` a ghost id gets.
 *
 * Each route is checked **four ways** — a real bug, a ghost id, a deleted
 * issue, and another tenant's issue. All four must be indistinguishable, or
 * the route is still an existence oracle even once it stops returning content.
 */
import { Permission, JwtPayload, Role } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException } from '@core/exceptions';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { UpdateIssueUseCase } from '@application/issues/use-cases/update-issue.use-case';
import { SetIssueStatusUseCase } from '@application/issues/use-cases/set-issue-status.use-case';
import {
  McpUpdateIssueUseCase,
  McpSetStatusUseCase,
} from '@application/mcp/use-cases/mcp.use-cases';
import { IssuesController } from './issues.controller';

const TENANT = 't1';
const OTHER_TENANT = 't2';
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

function issueOf(kind: IssueKind, shortId: string, tenantId = TENANT): IssueEntity {
  const created = IssueEntity.create({
    kind,
    tenantId,
    teamId: 'team-1',
    title: kind === IssueKind.BUG ? 'Payment page throws on submit' : 'Build the login screen',
    description: 'reproduction steps nobody outside the bug readers should see',
    createdBy: 'user-other',
    shortId,
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

/** "Tasks only, can edit" — the first custom role an admin builds. */
const TASK_ONLY_WRITER = [Permission.ISSUE_READ_TASK, Permission.ISSUE_WRITE];

const noopActivity = { execute: async () => undefined };

/** A repo holding at most one issue, addressable by both id and ref. */
function repoOf(issue: IssueEntity | null) {
  return {
    findById: async (id: string) =>
      issue && id === issue.id.toString() ? issue : null,
    findByRef: async (_tenantId: string, ref: string) =>
      issue && (ref === issue.shortId || ref === issue.id.toString()) ? issue : null,
    findChildren: async () => [],
    countChildren: async () => 0,
    update: async () => undefined,
  };
}

function controllerOver(issue: IssueEntity | null, perms: Permission[]): IssuesController {
  const repo = repoOf(issue);
  return new IssuesController(
    null as never,
    null as never,
    null as never,
    new UpdateIssueUseCase(
      repo as never,
      { findByIds: async () => [] } as never,
      { findById: async () => null } as never,
      noopActivity as never,
    ),
    new SetIssueStatusUseCase(repo as never, noopActivity as never),
    null as never,
    resolverWith(...perms),
    null as never, // getStability — not on the paths these rows drive
  );
}

/** Runs `fn` and reports the refusal message, or the answer it leaked. */
async function refusal(fn: () => Promise<unknown>): Promise<string> {
  try {
    const answer = await fn();
    return `ANSWERED: ${JSON.stringify(answer)}`;
  } catch (e) {
    if (e instanceof EntityNotFoundException) return (e as Error).message;
    throw e;
  }
}

/**
 * The four subjects that must be indistinguishable to a task-only writer: a
 * bug that exists, an id that never existed, an issue that was deleted, and
 * an issue belonging to another tenant.
 */
function fourWay(run: (c: IssuesController, ref: string) => Promise<unknown>) {
  const bug = issueOf(IssueKind.BUG, 'BUG-1');
  const otherTenantBug = issueOf(IssueKind.BUG, 'BUG-9', OTHER_TENANT);
  return Promise.all([
    refusal(() => run(controllerOver(bug, TASK_ONLY_WRITER), bug.id.toString())),
    refusal(() => run(controllerOver(null, TASK_ONLY_WRITER), 'ghost-id')),
    // Deleted: the row is gone, so the repository misses on an id that was
    // handed out while it still existed.
    refusal(() => run(controllerOver(null, TASK_ONLY_WRITER), bug.id.toString())),
    refusal(() =>
      run(controllerOver(otherTenantBug, TASK_ONLY_WRITER), otherTenantBug.id.toString()),
    ),
  ]);
}

describe('write routes on the split-read domain imply the read gate', () => {
  describe('PATCH /issues/:id', () => {
    it('answers an empty-body PATCH on a bug with "Issue not found", not the bug', async () => {
      // The headline: no mutation asked for, so nothing is written — the old
      // code simply mapped the loaded entity back out.
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const c = controllerOver(bug, TASK_ONLY_WRITER);
      const answer = await refusal(() => c.update(auth(), bug.id.toString(), {} as never));
      expect(answer).toBe('Issue not found');
      expect(answer).not.toContain('Payment page');
      expect(answer).not.toContain('reproduction steps');
    });

    it('is indistinguishable across bug / ghost / deleted / other tenant', async () => {
      const [real, ghost, deleted, foreign] = await fourWay((c, ref) =>
        c.update(auth(), ref, {} as never),
      );
      expect(real).toBe('Issue not found');
      expect([ghost, deleted, foreign]).toEqual([real, real, real]);
    });

    it('still serves a task to the same writer', async () => {
      const task = issueOf(IssueKind.TASK, 'TSK-1');
      const c = controllerOver(task, TASK_ONLY_WRITER);
      await expect(
        c.update(auth(), task.id.toString(), { title: 'renamed' } as never),
      ).resolves.toMatchObject({ kind: IssueKind.TASK });
    });

    it('serves the bug to a writer who also holds issue.read.bug', async () => {
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const c = controllerOver(bug, [...TASK_ONLY_WRITER, Permission.ISSUE_READ_BUG]);
      await expect(c.update(auth(), bug.id.toString(), {} as never)).resolves.toMatchObject({
        kind: IssueKind.BUG,
      });
    });
  });

  describe('PATCH /issues/:id/status', () => {
    it('refuses a bug for a task-only writer, and never moves it', async () => {
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const before = bug.status;
      const c = controllerOver(bug, TASK_ONLY_WRITER);
      const answer = await refusal(() =>
        c.changeStatus(auth(), bug.id.toString(), { status: 'done' } as never),
      );
      expect(answer).toBe('Issue not found');
      expect(bug.status).toBe(before);
    });

    it('is indistinguishable across bug / ghost / deleted / other tenant', async () => {
      const [real, ghost, deleted, foreign] = await fourWay((c, ref) =>
        c.changeStatus(auth(), ref, { status: 'done' } as never),
      );
      expect(real).toBe('Issue not found');
      expect([ghost, deleted, foreign]).toEqual([real, real, real]);
    });

    it('still moves a task for the same writer', async () => {
      const task = issueOf(IssueKind.TASK, 'TSK-1');
      const c = controllerOver(task, TASK_ONLY_WRITER);
      await expect(
        c.changeStatus(auth(), task.id.toString(), { status: 'done' } as never),
      ).resolves.toMatchObject({ kind: IssueKind.TASK });
    });
  });
});

// ---------------------------------------------------------------------------
// The two MCP twins. Same rule, same four subjects — an API key whose owner
// holds `issue.write` but not `issue.read.bug` must not read a bug back
// through `update_issue` or `set_issue_status`.
// ---------------------------------------------------------------------------

const ACTOR = {
  tenantId: TENANT,
  keyId: 'k1',
  keyName: 'bot',
  userId: ME,
  scope: 'read-write' as never,
  clientName: 'test',
};

const mcpDeps = (issue: IssueEntity | null) => ({
  repo: repoOf(issue),
  getTeams: { execute: async () => ({ getValue: () => [] }) },
  getRoadmaps: { execute: async () => ({ getValue: () => [] }) },
  users: { findById: async () => null, findByIds: async () => [] },
  events: { append: async () => undefined },
});

function mcpUpdateOver(issue: IssueEntity | null, perms: Permission[]): McpUpdateIssueUseCase {
  const d = mcpDeps(issue);
  return new McpUpdateIssueUseCase(
    new UpdateIssueUseCase(
      d.repo as never,
      { findByIds: async () => [] } as never,
      { findById: async () => null } as never,
      noopActivity as never,
    ),
    d.getTeams as never,
    d.getRoadmaps as never,
    d.repo as never,
    d.users as never,
    d.events as never,
    resolverWith(...perms),
  );
}

function mcpStatusOver(issue: IssueEntity | null, perms: Permission[]): McpSetStatusUseCase {
  const d = mcpDeps(issue);
  return new McpSetStatusUseCase(
    new SetIssueStatusUseCase(d.repo as never, noopActivity as never),
    d.getTeams as never,
    d.repo as never,
    d.users as never,
    d.events as never,
    resolverWith(...perms),
  );
}

/** The four MCP subjects, reported as the failure message (or the leak). */
function mcpFourWay<T>(
  build: (issue: IssueEntity | null) => { execute: (a: never) => Promise<{ isFailure: boolean; error?: unknown; getValue: () => T }> },
  dtoFor: (ref: string) => Record<string, unknown>,
) {
  const bug = issueOf(IssueKind.BUG, 'BUG-1');
  const foreign = issueOf(IssueKind.BUG, 'BUG-9', OTHER_TENANT);
  const run = async (issue: IssueEntity | null, ref: string) => {
    const r = await build(issue).execute({ actor: ACTOR, dto: dtoFor(ref) } as never);
    return r.isFailure ? String(r.error) : `ANSWERED: ${JSON.stringify(r.getValue())}`;
  };
  return Promise.all([
    run(bug, bug.shortId),
    run(null, 'BUG-1'),
    run(null, bug.shortId),
    run(foreign, 'BUG-1'),
  ]);
}

describe('MCP twins of the write routes imply the read gate too', () => {
  it('update_issue is indistinguishable across bug / ghost / deleted / other tenant', async () => {
    const [real, ghost, deleted, foreign] = await mcpFourWay(
      (issue) => mcpUpdateOver(issue, TASK_ONLY_WRITER) as never,
      (ref) => ({ issue: ref }),
    );
    expect(real).toBe('Issue "BUG-1" not found');
    expect([ghost, deleted, foreign]).toEqual([real, real, real]);
  });

  it('set_issue_status is indistinguishable across bug / ghost / deleted / other tenant', async () => {
    const [real, ghost, deleted, foreign] = await mcpFourWay(
      (issue) => mcpStatusOver(issue, TASK_ONLY_WRITER) as never,
      (ref) => ({ issue: ref, status: 'done' }),
    );
    expect(real).toBe('Issue "BUG-1" not found');
    expect([ghost, deleted, foreign]).toEqual([real, real, real]);
  });

  it('update_issue still serves a task to the same key owner', async () => {
    const task = issueOf(IssueKind.TASK, 'TSK-1');
    const r = await mcpUpdateOver(task, TASK_ONLY_WRITER).execute({
      actor: ACTOR,
      dto: { issue: 'TSK-1', title: 'renamed' } as never,
    });
    expect(r.isSuccess).toBe(true);
  });

  it('update_issue serves a bug to a key owner holding issue.read.bug', async () => {
    const bug = issueOf(IssueKind.BUG, 'BUG-1');
    const r = await mcpUpdateOver(bug, [...TASK_ONLY_WRITER, Permission.ISSUE_READ_BUG]).execute({
      actor: ACTOR,
      dto: { issue: 'BUG-1' } as never,
    });
    expect(r.isSuccess).toBe(true);
  });
});
