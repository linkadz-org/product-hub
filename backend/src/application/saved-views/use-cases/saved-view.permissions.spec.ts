import { canMutateSavedView, sortSavedViews } from './saved-view.use-cases';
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
