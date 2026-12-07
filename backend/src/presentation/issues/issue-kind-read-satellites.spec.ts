/**
 * Task 12 — the paths *beside* `GET /issues/:id` that reach an issue by id.
 *
 * Each of these hands back something about one issue, so each is an existence
 * oracle with the same 403-vs-404 problem: a caller who may not read bugs must
 * not learn that BUG-1 exists by watching the answer change shape. They all
 * answer the same way the detail route does — "not found" — or, where a
 * refusal would itself be the signal (a tally list), with the same empty
 * answer an issue with no reactions gives.
 */
import { Permission, JwtPayload, Role } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException } from '@core/exceptions';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetIssueCommentsUseCase } from '@application/activity/use-cases';
import { GetIssueLinksUseCase } from '@application/issue-links/use-cases';
import { GetReactionsUseCase, ToggleReactionUseCase } from '@application/reactions/use-cases';
import { GetCodeLinksUseCase } from '@application/integrations/use-cases';
import { ReactionTargetType } from '@application/reactions/domain/reaction-target-type.enum';
import { RelationType } from '@application/issue-links/domain/relation-type.enum';
import { IssueActivityController } from '../activity/issue-activity.controller';
import { IssueLinksController } from '../issue-links/issue-links.controller';
import { ReactionsController } from '../reactions/reactions.controller';
import { CodeLinksController } from '../integrations/code-links.controller';

const TENANT = 't1';
const ME = 'user-me';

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
    title: `${kind} ${shortId}`,
    createdBy: 'user-other',
    shortId,
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

const TASK_ONLY = [Permission.ISSUE_READ_TASK, Permission.COMMENT_WRITE, Permission.REACTION_WRITE];

describe('kind-aware reads on the paths that reach an issue by id', () => {
  describe("GET /issues/:issueId/comments", () => {
    function controller(issue: IssueEntity, perms: Permission[]): IssueActivityController {
      const comments = { findByIssue: async () => [] };
      const issues = { findById: async () => issue };
      return new IssueActivityController(
        new GetIssueCommentsUseCase(comments as never, issues as never),
        null as never,
        null as never,
        null as never,
        resolverWith(...perms),
      );
    }

    it("404s on a bug's thread for a task-only reader", async () => {
      const c = controller(issueOf(IssueKind.BUG, 'BUG-1'), TASK_ONLY);
      await expect(c.list(auth(), 'BUG-1')).rejects.toBeInstanceOf(EntityNotFoundException);
    });

    it("serves a task's thread to the same reader", async () => {
      const c = controller(issueOf(IssueKind.TASK, 'TSK-1'), TASK_ONLY);
      await expect(c.list(auth(), 'TSK-1')).resolves.toEqual([]);
    });
  });

  describe('GET /issue-links', () => {
    function controller(
      source: IssueEntity,
      other: IssueEntity,
      perms: Permission[],
    ): IssueLinksController {
      const links = {
        findForIssue: async () => [
          {
            id: 'link-1',
            sourceId: source.id.toString(),
            targetId: other.id.toString(),
            relationType: RelationType.RELATED_TO,
          },
        ],
      };
      const byId: Record<string, IssueEntity> = {
        [source.id.toString()]: source,
        [other.id.toString()]: other,
      };
      const issues = { findById: async (id: string) => byId[id] ?? null };
      return new IssueLinksController(
        new GetIssueLinksUseCase(links as never, issues as never),
        null as never,
        null as never,
        resolverWith(...perms),
      );
    }

    it('404s when the issue whose links were asked for is an unreadable kind', async () => {
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const c = controller(bug, issueOf(IssueKind.TASK, 'TSK-1'), TASK_ONLY);
      await expect(
        c.list(auth(), { issueId: bug.id.toString() } as never),
      ).rejects.toBeInstanceOf(EntityNotFoundException);
    });

    it('drops the far end of a link when that end is an unreadable kind', async () => {
      const task = issueOf(IssueKind.TASK, 'TSK-1');
      const c = controller(task, issueOf(IssueKind.BUG, 'BUG-1'), TASK_ONLY);
      await expect(c.list(auth(), { issueId: task.id.toString() } as never)).resolves.toEqual([]);
    });
  });

  describe('reactions on an issue', () => {
    const added: unknown[] = [];
    function controller(issue: IssueEntity | null, perms: Permission[]): ReactionsController {
      const reactions = {
        findByTarget: async () => [],
        findOne: async () => null,
        add: async (r: unknown) => {
          added.push(r);
        },
        removeById: async () => undefined,
      };
      const issues = { findById: async () => issue };
      return new ReactionsController(
        new GetReactionsUseCase(reactions as never, issues as never),
        new ToggleReactionUseCase(reactions as never, issues as never),
        resolverWith(...perms),
      );
    }

    it("answers a bug's tallies with the same empty list an unreacted issue gives", async () => {
      const c = controller(issueOf(IssueKind.BUG, 'BUG-1'), TASK_ONLY);
      await expect(
        c.list(auth(), { targetType: ReactionTargetType.Issue, targetId: 'BUG-1' } as never),
      ).resolves.toEqual([]);
    });

    it('404s a toggle on a bug for a task-only reader', async () => {
      const c = controller(issueOf(IssueKind.BUG, 'BUG-1'), TASK_ONLY);
      await expect(
        c.toggle(auth(), {
          targetType: ReactionTargetType.Issue,
          targetId: 'BUG-1',
          emoji: '👍',
        } as never),
      ).rejects.toBeInstanceOf(EntityNotFoundException);
    });

    it('allows the same toggle on a task', async () => {
      const c = controller(issueOf(IssueKind.TASK, 'TSK-1'), TASK_ONLY);
      await expect(
        c.toggle(auth(), {
          targetType: ReactionTargetType.Issue,
          targetId: 'TSK-1',
          emoji: '👍',
        } as never),
      ).resolves.toEqual([]);
    });

    // The pair that matters. Covering only the bug case is what let the hole
    // through: an existing bug answered 404 while an id matching *no* issue
    // answered 200, so the 404 itself told the caller BUG-1 exists.
    it('answers a ghost id exactly as it answers an existing bug — both 404', async () => {
      const onBug = controller(issueOf(IssueKind.BUG, 'BUG-1'), TASK_ONLY);
      const onGhost = controller(null, TASK_ONLY);
      const body = (targetId: string) => ({
        targetType: ReactionTargetType.Issue,
        targetId,
        emoji: '👍',
      });

      const bug = await onBug.toggle(auth(), body('BUG-1') as never).catch((e: unknown) => e);
      const ghost = await onGhost.toggle(auth(), body('nope') as never).catch((e: unknown) => e);

      expect(bug).toBeInstanceOf(EntityNotFoundException);
      expect(ghost).toBeInstanceOf(EntityNotFoundException);
      expect((ghost as Error).message).toEqual((bug as Error).message);
    });

    it('writes no reaction row against a target that does not exist', async () => {
      added.length = 0;
      const c = controller(null, [...TASK_ONLY, Permission.ISSUE_READ_BUG]);
      await expect(
        c.toggle(auth(), {
          targetType: ReactionTargetType.Issue,
          targetId: 'nope',
          emoji: '👍',
        } as never),
      ).rejects.toBeInstanceOf(EntityNotFoundException);
      expect(added).toEqual([]);
    });

    // A deleted issue is a ghost id — `findById` returns null for both — so the
    // commit message's claim ("the same answer a deleted one gives") is only
    // true once the ghost branch refuses too.
    it('answers a deleted issue the same way', async () => {
      const c = controller(null, [...TASK_ONLY, Permission.ISSUE_READ_BUG]);
      await expect(
        c.toggle(auth(), {
          targetType: ReactionTargetType.Issue,
          targetId: 'deleted-issue-id',
          emoji: '👍',
        } as never),
      ).rejects.toBeInstanceOf(EntityNotFoundException);
    });

    // Tenant isolation, same answer: another workspace's issue id must not
    // become a reaction row in yours.
    it("refuses another workspace's issue id with the same 404", async () => {
      const foreign = issueOf(IssueKind.TASK, 'TSK-9', 'other-tenant');
      const c = controller(foreign, [...TASK_ONLY, Permission.ISSUE_READ_BUG]);
      await expect(
        c.toggle(auth(), {
          targetType: ReactionTargetType.Issue,
          targetId: 'TSK-9',
          emoji: '👍',
        } as never),
      ).rejects.toBeInstanceOf(EntityNotFoundException);
    });
  });

  /**
   * `GET /code-links?subjectId=` — the Development panel. It stays
   * `@AuthenticatedOnly()` (ruling R15: the panel renders unconditionally on
   * every issue and roadmap-item detail page, so an INTEGRATION_MANAGE gate
   * would break product, tester and developer), but the *rows* it returns
   * carry branch names and commit subjects, which routinely quote the ref and
   * the title. Non-empty versus empty separated a real bug from a ghost id, and
   * the contents leaked more than existence.
   *
   * Gated on the subject issue's own readability, answered with the same empty
   * list a subject with no commits gives. A roadmap item id matches no issue
   * and is unaffected.
   */
  describe('GET /code-links', () => {
    const row = (subjectId: string, subjectType: 'issue' | 'roadmap_item' = 'issue') => ({
      id: 'cl-1',
      subjectType,
      subjectId,
      kind: 'commit',
      repo: 'acme/app',
      sha: 'abcdef1234567',
      number: 0,
      title: 'fix(BUG-1): the crash on the secret screen',
      branch: 'fix/BUG-1-secret-screen',
      baseBranch: '',
      state: '',
      authorName: 'Dev',
      authorAvatarUrl: '',
      url: '',
      matchedBy: 'branch',
      occurredAt: new Date(),
      ciState: '',
      ciContext: '',
      ciBranch: '',
      ciUrl: '',
      ciAt: null,
    });

    /**
     * `withRows` is the subject the store actually holds commits for —
     * everything else answers empty, exactly as the repository does. That is
     * what makes the ghost side of each pair honest rather than stubbed.
     */
    function controller(
      issue: IssueEntity | null,
      perms: Permission[],
      withRows?: string,
      subjectType: 'issue' | 'roadmap_item' = 'issue',
    ): CodeLinksController {
      const links = {
        findForSubject: async (_t: string, id: string) =>
          id === withRows ? [row(id, subjectType)] : [],
      };
      const issues = { findById: async () => issue };
      return new CodeLinksController(
        new GetCodeLinksUseCase(links as never, issues as never),
        null as never,
        null as never,
        null as never,
        resolverWith(...perms),
      );
    }

    it("answers a bug's code links exactly as it answers a ghost id — both empty", async () => {
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const onBug = controller(bug, TASK_ONLY, bug.id.toString());
      const onGhost = controller(null, TASK_ONLY, bug.id.toString());

      const real = await onBug.list(auth(), { subjectId: bug.id.toString() } as never);
      const ghost = await onGhost.list(auth(), { subjectId: 'nope' } as never);

      expect(real).toEqual([]);
      expect(real).toEqual(ghost);
    });

    it("leaks neither the bug's ref nor its title through a branch or commit subject", async () => {
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const c = controller(bug, TASK_ONLY, bug.id.toString());
      const body = JSON.stringify(await c.list(auth(), { subjectId: bug.id.toString() } as never));
      expect(body).not.toContain('BUG-1');
      expect(body).not.toContain('secret');
    });

    it("serves a task's code links to the same reader", async () => {
      const task = issueOf(IssueKind.TASK, 'TSK-1');
      const c = controller(task, TASK_ONLY, task.id.toString());
      await expect(
        c.list(auth(), { subjectId: task.id.toString() } as never),
      ).resolves.toHaveLength(1);
    });

    it('serves a subject that is not an issue at all — a roadmap item', async () => {
      // `findById` on the issue store misses, exactly as it does for a ghost —
      // but the *row* says `roadmap_item`, so the miss says nothing and the
      // panel still renders. Its own gate is flat `roadmap.read`.
      const c = controller(
        null,
        [...TASK_ONLY, Permission.ISSUE_READ_BUG, Permission.ROADMAP_READ],
        'item-1',
        'roadmap_item',
      );
      await expect(c.list(auth(), { subjectId: 'item-1' } as never)).resolves.toHaveLength(1);
    });

    it('serves a bug to a reader who holds issue.read.bug', async () => {
      const bug = issueOf(IssueKind.BUG, 'BUG-1');
      const c = controller(bug, [...TASK_ONLY, Permission.ISSUE_READ_BUG], bug.id.toString());
      await expect(c.list(auth(), { subjectId: bug.id.toString() } as never))
        .resolves.toHaveLength(1);
    });
  });
});
