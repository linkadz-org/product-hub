/**
 * `POST /v1/favourites` is `@AuthenticatedOnly()` and, before this spec, checked
 * **no permission at all** on the thing being pinned. It looks the entity up by
 * ref and snapshots its `title` into the response, so a caller who may not read
 * bugs could pin `BUG-1` and read its title straight back. That is a content
 * leak, not merely an existence oracle.
 *
 * Every case here is the same pair: **an entity that exists but the caller may
 * not read, versus an id that matches nothing.** Both must answer identically —
 * a test that only checked the readable case is what let this through on the
 * reaction route.
 */
import { Permission, JwtPayload, Role } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException } from '@core/exceptions';
import { IssueEntity } from '@application/issues/domain/entities/issue.entity';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { AddFavouriteUseCase } from '@application/favourites/use-cases';
import { FavouriteKind } from '@application/favourites/domain/favourite-kind.enum';
import { FavouritesController } from './favourites.controller';

const TENANT = 't1';
const ME = 'user-me';

function resolverWith(...perms: Permission[]): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => 'custom' } as never,
    { findByKey: async () => ({ key: 'custom', permissions: perms }) } as never,
  );
}

const auth = (): JwtPayload =>
  ({ tenantId: TENANT, userId: ME, name: 'Me', role: 'custom' as Role } as JwtPayload);

function bug(): IssueEntity {
  const created = IssueEntity.create({
    kind: IssueKind.BUG,
    tenantId: TENANT,
    teamId: 'team-1',
    title: 'The secret bug title',
    createdBy: 'user-other',
    shortId: 'BUG-1',
  });
  if (created.isFailure) throw new Error(created.error as string);
  return created.getValue();
}

interface Stores {
  issue?: IssueEntity | null;
  doc?: { id: { toString: () => string }; title: string } | null;
  roadmapItem?: { id: string; title: string } | null;
}

function controller(stores: Stores, perms: Permission[]): FavouritesController {
  const user = {
    tenantId: TENANT,
    favourites: [] as unknown[],
    addFavourite(ref: unknown) {
      this.favourites.push(ref);
    },
  };
  const roadmap = {
    id: { toString: () => 'rm-1' },
    tenantId: TENANT,
    items: stores.roadmapItem ? [stores.roadmapItem] : [],
  };
  const add = new AddFavouriteUseCase(
    { findById: async () => user, update: async () => undefined } as never,
    { findByRef: async () => stores.issue ?? null } as never,
    { findById: async () => roadmap } as never,
    { findByIdOrRef: async () => stores.doc ?? null } as never,
  );
  return new FavouritesController(null as never, add, null as never, resolverWith(...perms));
}

const TASK_ONLY = [Permission.ISSUE_READ_TASK];

describe('POST /favourites — pinning something you may not read', () => {
  describe('an issue', () => {
    it('answers a bug and a ghost id identically for a task-only reader', async () => {
      const onBug = controller({ issue: bug() }, TASK_ONLY);
      const onGhost = controller({ issue: null }, TASK_ONLY);
      const body = { kind: FavouriteKind.Issue, refId: 'BUG-1' };

      const real = await onBug.add(auth(), body as never).catch((e: unknown) => e);
      const ghost = await onGhost.add(auth(), body as never).catch((e: unknown) => e);

      expect(real).toBeInstanceOf(EntityNotFoundException);
      expect(ghost).toBeInstanceOf(EntityNotFoundException);
      expect((real as Error).message).toEqual((ghost as Error).message);
    });

    it("never puts the bug's title in the answer", async () => {
      const c = controller({ issue: bug() }, TASK_ONLY);
      const err = await c
        .add(auth(), { kind: FavouriteKind.Issue, refId: 'BUG-1' } as never)
        .catch((e: unknown) => e);
      expect(JSON.stringify(err)).not.toContain('The secret bug title');
      expect((err as Error).message).not.toContain('The secret bug title');
    });

    it('still pins a bug for a reader who holds issue.read.bug', async () => {
      const c = controller({ issue: bug() }, [...TASK_ONLY, Permission.ISSUE_READ_BUG]);
      const pins = await c.add(auth(), { kind: FavouriteKind.Issue, refId: 'BUG-1' } as never);
      expect(pins).toHaveLength(1);
      expect(pins[0].title).toBe('The secret bug title');
    });
  });

  describe('a doc', () => {
    const doc = { id: { toString: () => 'doc-1' }, title: 'Secret doc title' };

    it('answers an existing doc and a ghost id identically without doc.read', async () => {
      const onDoc = controller({ doc }, TASK_ONLY);
      const onGhost = controller({ doc: null }, TASK_ONLY);
      const body = { kind: FavouriteKind.Doc, refId: 'DOC-1' };

      const real = await onDoc.add(auth(), body as never).catch((e: unknown) => e);
      const ghost = await onGhost.add(auth(), body as never).catch((e: unknown) => e);

      expect(real).toBeInstanceOf(EntityNotFoundException);
      expect((real as Error).message).toEqual((ghost as Error).message);
      expect((real as Error).message).not.toContain('Secret doc title');
    });

    it('pins it for a reader who holds doc.read', async () => {
      const c = controller({ doc }, [Permission.DOC_READ]);
      const pins = await c.add(auth(), { kind: FavouriteKind.Doc, refId: 'DOC-1' } as never);
      expect(pins[0].title).toBe('Secret doc title');
    });
  });

  describe('a roadmap item', () => {
    const item = { id: 'item-1', title: 'Secret item title' };
    const body = { kind: FavouriteKind.RoadmapItem, refId: 'item-1', roadmapId: 'rm-1' };

    it('answers an existing item and a ghost id identically without roadmap.read', async () => {
      const onItem = controller({ roadmapItem: item }, TASK_ONLY);
      const onGhost = controller({ roadmapItem: null }, TASK_ONLY);

      const real = await onItem.add(auth(), body as never).catch((e: unknown) => e);
      const ghost = await onGhost.add(auth(), body as never).catch((e: unknown) => e);

      expect(real).toBeInstanceOf(EntityNotFoundException);
      expect((real as Error).message).toEqual((ghost as Error).message);
      expect((real as Error).message).not.toContain('Secret item title');
    });

    it('pins it for a reader who holds roadmap.read', async () => {
      const c = controller({ roadmapItem: item }, [Permission.ROADMAP_READ]);
      const pins = await c.add(auth(), body as never);
      expect(pins[0].title).toBe('Secret item title');
    });
  });
});
