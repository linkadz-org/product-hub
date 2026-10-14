/**
 * D1 — `GET /v1/public/teams/:token/items/:itemId/comments` called
 * `comments.getValue()` unchecked. `GetIssueCommentsUseCase` can now fail
 * (Task 12 made it kind-aware and made it re-read the issue), and a failed
 * `Result` throws a raw `Error` out of `getValue()` — a 500 on a public route
 * where the answer used to be a list.
 *
 * Two ways it fails here, both fixed below:
 *  - the route resolves the card by **ref** (`findByRef`, shortId *or* uuid)
 *    while the comments use-case looks it up by **id** (`findById`), so a
 *    shortId `itemId` made the second read miss;
 *  - nothing checked `isFailure` before `getValue()`, which is the check
 *    `IssueLinksController` and `IssueActivityController` both added.
 */
import { EntityNotFoundException } from '@core/exceptions';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GetIssueUseCase } from '@application/issues/use-cases/get-issue.use-case';
import { GetIssueCommentsUseCase } from '@application/activity/use-cases';
import { PublicTeamsController } from './public-teams.controller';

const TENANT = 't1';
const TEAM = 'team-1';

function card(): IssueEntity {
  const created = IssueEntity.create({
    kind: IssueKind.TASK,
    tenantId: TENANT,
    teamId: TEAM,
    title: 'A shared card',
    createdBy: 'user-other',
    shortId: 'TSK-1',
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

/**
 * `byRef` resolves shortId *and* uuid, the way the real repository does;
 * `byId` resolves the uuid only. A controller that forwards the raw `itemId`
 * rather than the resolved id misses on the second store.
 */
function controller(issue: IssueEntity, comments: unknown[]): PublicTeamsController {
  const issues = {
    findByRef: async (_t: string, ref: string) =>
      (ref === 'TSK-1' || ref === issue.id.toString() ? issue : null),
    findById: async (id: string) => (id === issue.id.toString() ? issue : null),
    childRollups: async () => ({}),
  };
  const team = {
    id: { toString: () => TEAM },
    tenantId: TENANT,
  };
  return new PublicTeamsController(
    { execute: async () => ({ isFailure: false, getValue: () => team }) } as never,
    null as never,
    new GetIssueUseCase(issues as never),
    new GetIssueCommentsUseCase({ findByIssue: async () => comments } as never, issues as never),
    null as never,
  );
}

describe('GET /public/teams/:token/items/:itemId/comments', () => {
  it('serves the card when the itemId is a uuid', async () => {
    const issue = card();
    const c = controller(issue, [{ id: 'c1' }]);
    await expect(c.comments('tok', issue.id.toString())).resolves.toHaveLength(1);
  });

  // Was a raw `Error` out of an unchecked `getValue()` → 500.
  it('serves the card when the itemId is a shortId, rather than crashing', async () => {
    const issue = card();
    const c = controller(issue, [{ id: 'c1' }]);
    await expect(c.comments('tok', 'TSK-1')).resolves.toHaveLength(1);
  });

  it('answers a card that is not on this board with the share-link 404', async () => {
    const c = controller(card(), []);
    const err = await c.comments('tok', 'NOPE-9').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EntityNotFoundException);
  });

  // The `isFailure` guard itself: a comments read that fails for any reason
  // must surface as the route's own 404, never as a raw Error.
  it('never throws a raw Error when the comments read fails', async () => {
    const issue = card();
    const c = controller(issue, []);
    const comments = (c as unknown as { getIssueComments: GetIssueCommentsUseCase })
      .getIssueComments;
    jest
      .spyOn(comments, 'execute')
      .mockResolvedValue({ isFailure: true, error: 'Issue not found' } as never);

    const err = await c.comments('tok', issue.id.toString()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EntityNotFoundException);
  });
});
