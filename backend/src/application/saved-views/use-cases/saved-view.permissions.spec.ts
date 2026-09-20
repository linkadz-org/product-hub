import {
  canMutateSavedView,
  canShareSavedView,
  sortSavedViews,
  SAVED_VIEW_SHARE_FORBIDDEN,
  CreateSavedViewUseCase,
  UpdateSavedViewUseCase,
} from './saved-view.use-cases';
import { SavedViewEntity } from '../domain/entities/saved-view.entity';
import { Permission } from '@core/interfaces';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';

const view = (ownerId: string, shared = false) => ({ ownerId, shared });

/** The permission set a *seeded* role really has — read from the same
 *  catalogue a fresh tenant is provisioned with, so these rows assert the
 *  outcome a real tenant gets rather than a hand-written list. */
const permsOf = (roleKey: string): ReadonlySet<Permission> =>
  new Set((DEFAULT_ROLES.find((r) => r.key === roleKey)?.permissions ?? []) as Permission[]);

describe('canMutateSavedView', () => {
  it('chủ sở hữu sửa được view của mình', () => {
    expect(canMutateSavedView(view('u1'), { id: 'u1', permissions: permsOf('tester') })).toBe(true);
  });

  it('người khác KHÔNG sửa được view riêng tư', () => {
    expect(canMutateSavedView(view('u1'), { id: 'u2', permissions: permsOf('tester') })).toBe(false);
  });

  it('người khác KHÔNG sửa được view shared', () => {
    expect(canMutateSavedView(view('u1', true), { id: 'u2', permissions: permsOf('product') })).toBe(false);
  });

  it('người giữ savedview.manage (admin) sửa được mọi view', () => {
    expect(canMutateSavedView(view('u1', true), { id: 'u2', permissions: permsOf('admin') })).toBe(true);
  });
});

// ── savedview.share (Task 11, Item B) ────────────────────────────────────
//
// `POST /saved-views` and `PATCH /saved-views/:id` are gated on
// `savedview.write` and used to pass `shared` straight to `setShared`, so a
// custom role built without `savedview.share` could still publish a view to
// the whole workspace.

describe('canShareSavedView', () => {
  it.each(DEFAULT_ROLES.map((r) => r.key))(
    'vai trò seeded "%s" vẫn chia sẻ được — nó nằm trong COMMON_SIX, nên hành vi không đổi',
    (roleKey) => {
      expect(canShareSavedView({ id: 'u1', permissions: permsOf(roleKey) })).toBe(true);
    },
  );

  it('một custom role thiếu savedview.share thì KHÔNG chia sẻ được', () => {
    const custom = new Set([Permission.SAVEDVIEW_WRITE]);
    expect(canShareSavedView({ id: 'u1', permissions: custom })).toBe(false);
  });
});

describe('savedview.share được cưỡng chế ở cả POST lẫn PATCH', () => {
  const TENANT = 't1';
  /** A custom role: may write saved views, may not share them. */
  const writerOnly = { id: 'u1', permissions: new Set([Permission.SAVEDVIEW_WRITE]) };
  const sharer = {
    id: 'u1',
    permissions: new Set([Permission.SAVEDVIEW_WRITE, Permission.SAVEDVIEW_SHARE]),
  };
  const query = { kind: 'bug' } as never;

  function repoWith(existing?: SavedViewEntity) {
    const saved: SavedViewEntity[] = [];
    return {
      saved,
      repo: {
        countByOwner: async () => 0,
        findById: async () => existing ?? null,
        save: async (v: SavedViewEntity) => {
          saved.push(v);
        },
      },
    };
  }

  function ownView(shared = false): SavedViewEntity {
    const created = SavedViewEntity.create({
      tenantId: TENANT,
      ownerId: 'u1',
      name: 'Mine',
      shared,
      query,
      order: 0,
    });
    if (created.isFailure) throw new Error(created.error as string);
    return created.getValue();
  }

  it('POST shared:true bị từ chối — không phải im lặng lưu thành private', async () => {
    const { repo, saved } = repoWith();
    const uc = new CreateSavedViewUseCase(repo as never);
    const r = await uc.execute({
      tenantId: TENANT,
      actor: writerOnly,
      dto: { name: 'Team view', shared: true, query },
    });
    expect(r.isFailure).toBe(true);
    expect(r.error).toBe(SAVED_VIEW_SHARE_FORBIDDEN);
    // Nothing was written at all — not even a private copy.
    expect(saved).toHaveLength(0);
  });

  it('POST shared:false (hoặc bỏ trống) vẫn được, không cần quyền share', async () => {
    const { repo, saved } = repoWith();
    const uc = new CreateSavedViewUseCase(repo as never);
    const r = await uc.execute({
      tenantId: TENANT,
      actor: writerOnly,
      dto: { name: 'My view', query },
    });
    expect(r.isSuccess).toBe(true);
    expect(saved).toHaveLength(1);
    expect(saved[0].shared).toBe(false);
  });

  it('POST shared:true được khi giữ savedview.share', async () => {
    const { repo, saved } = repoWith();
    const uc = new CreateSavedViewUseCase(repo as never);
    const r = await uc.execute({
      tenantId: TENANT,
      actor: sharer,
      dto: { name: 'Team view', shared: true, query },
    });
    expect(r.isSuccess).toBe(true);
    expect(saved[0].shared).toBe(true);
  });

  it('PATCH shared:true trên view của chính mình vẫn bị từ chối', async () => {
    const existing = ownView(false);
    const { repo } = repoWith(existing);
    const uc = new UpdateSavedViewUseCase(repo as never);
    const r = await uc.execute({
      tenantId: TENANT,
      id: 'v1',
      actor: writerOnly,
      dto: { shared: true },
    });
    expect(r.isFailure).toBe(true);
    expect(r.error).toBe(SAVED_VIEW_SHARE_FORBIDDEN);
    expect(existing.shared).toBe(false);
  });

  it('PATCH shared:false luôn được — gỡ chia sẻ là thu hồi quyền, không phải cấp', async () => {
    const existing = ownView(true);
    const { repo } = repoWith(existing);
    const uc = new UpdateSavedViewUseCase(repo as never);
    const r = await uc.execute({
      tenantId: TENANT,
      id: 'v1',
      actor: writerOnly,
      dto: { shared: false },
    });
    expect(r.isSuccess).toBe(true);
    expect(existing.shared).toBe(false);
  });

  it('PATCH không đụng tới `shared` thì không cần quyền share', async () => {
    const existing = ownView(true);
    const { repo } = repoWith(existing);
    const uc = new UpdateSavedViewUseCase(repo as never);
    const r = await uc.execute({
      tenantId: TENANT,
      id: 'v1',
      actor: writerOnly,
      dto: { name: 'Renamed' },
    });
    expect(r.isSuccess).toBe(true);
    expect(existing.shared).toBe(true);
  });
});

describe('sortSavedViews', () => {
  it('view của tôi trước (theo order), view shared sau (theo tên A→Z)', () => {
    const rows = [
      { id: 'c', ownerId: 'u2', shared: true, name: 'Beta', order: 0 },
      { id: 'a', ownerId: 'u1', shared: false, name: 'Zeta', order: 1 },
      { id: 'b', ownerId: 'u1', shared: false, name: 'Alpha', order: 0 },
      { id: 'd', ownerId: 'u3', shared: true, name: 'Alpha', order: 9 },
    ];
    expect(sortSavedViews(rows, 'u1').map((v) => v.id)).toEqual(['b', 'a', 'd', 'c']);
  });
});
