import { Permission } from '@core/interfaces';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository } from '../repositories/role.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { ROLE_ERRORS } from '../domain/role-error-codes';
import { CreateRoleDto, DeleteRoleDto, UpdateRoleDto } from '../dtos/role.dtos';
import { CreateRoleUseCase, DeleteRoleUseCase, UpdateRoleUseCase } from './role.use-cases';

function role(overrides: Partial<{
  key: string;
  name: string;
  permissions: string[];
  isSystem: boolean;
  order: number;
}> = {}): RoleEntity {
  return RoleEntity.create({
    tenantId: 't1',
    key: overrides.key ?? 'admin',
    name: overrides.name ?? overrides.key ?? 'Admin',
    description: '',
    permissions: overrides.permissions ?? [],
    isSystem: overrides.isSystem ?? false,
    order: overrides.order ?? 0,
  });
}

describe('Role lockout invariants', () => {
  let store: Map<string, RoleEntity>;
  let counts: Record<string, number>;
  let repo: IRoleRepository;
  let users: IPermissionUserPort;
  let resolver: { invalidateTenant: jest.Mock; invalidateUser: jest.Mock; permissionsFor: jest.Mock };

  let updateRole: (tenantId: string, key: string, dto: UpdateRoleDto) => Promise<unknown>;
  let deleteRole: (tenantId: string, key: string, dto?: DeleteRoleDto) => Promise<unknown>;
  let createRole: (tenantId: string, dto: CreateRoleDto) => Promise<unknown>;

  beforeEach(() => {
    // Fixture: admin (system, holds settings.manage, 1 user), guest (system,
    // no permissions), qa-lead and tester (custom, non-system). qa-lead has
    // holders; tester is the valid reassignment target.
    store = new Map<string, RoleEntity>([
      ['admin', role({ key: 'admin', isSystem: true, permissions: [Permission.SETTINGS_MANAGE] })],
      ['guest', role({ key: 'guest', isSystem: true, permissions: [] })],
      ['qa-lead', role({ key: 'qa-lead', isSystem: false, permissions: [] })],
      ['tester', role({ key: 'tester', isSystem: false, permissions: [] })],
    ]);
    counts = { admin: 1, guest: 0, 'qa-lead': 2, tester: 0 };

    repo = {
      findByTenant: jest.fn(async () => [...store.values()]),
      findByKey: jest.fn(async (_t: string, k: string) => store.get(k) ?? null),
      save: jest.fn(async (r: RoleEntity) => { store.set(r.key, r); return r; }),
      delete: jest.fn(async (_t: string, k: string) => { store.delete(k); }),
    };
    users = {
      findRoleKey: jest.fn(async () => null),
      countByRoleKey: jest.fn(async (_t: string, key: string) => counts[key] ?? 0),
      countAllByRoleKey: jest.fn(async (_t: string, key: string) => counts[key] ?? 0),
      reassignRole: jest.fn(async () => undefined),
    };
    // An actor holding the whole catalogue: this spec is about lockout, so the
    // escalation invariant must never be what fails a row here.
    resolver = {
      invalidateTenant: jest.fn(),
      invalidateUser: jest.fn(),
      permissionsFor: jest.fn(async () => new Set<string>(Object.values(Permission))),
    };

    updateRole = (tenantId, key, dto) =>
      new UpdateRoleUseCase(repo, users, resolver as any, { execute: jest.fn(async () => undefined) } as any).execute({
        tenantId,
        actorUserId: 'actor',
        actorName: 'Actor',
        key,
        dto,
      });
    deleteRole = (tenantId, key, dto) =>
      new DeleteRoleUseCase(repo, users, resolver as any, { execute: jest.fn(async () => undefined) } as any).execute({ actorUserId: 'actor', actorName: 'Actor', tenantId, key, dto });
    createRole = (tenantId, dto) =>
      new CreateRoleUseCase(repo, resolver as any, { execute: jest.fn(async () => undefined) } as any).execute({
        tenantId,
        actorUserId: 'actor',
        actorName: 'Actor',
        dto,
      });
  });

  it('rejects an update that leaves no user holding settings.manage', async () => {
    // one tenant, one admin user, admin role is the only holder
    await expect(updateRole('t1', 'admin', { permissions: [Permission.ISSUE_WRITE] }))
      .rejects.toMatchObject({ code: ROLE_ERRORS.LAST_ADMIN });
  });

  it('allows stripping settings.manage when another role still holds it', async () => {
    // a second role 'owner' holds settings.manage and has a user
    store.set('owner', role({ key: 'owner', isSystem: false, permissions: [Permission.SETTINGS_MANAGE] }));
    counts.owner = 1;

    await expect(updateRole('t1', 'admin', { permissions: [Permission.ISSUE_WRITE] }))
      .resolves.toBeDefined();
  });

  it('allows editing a system role that is not the last admin', async () => {
    await expect(updateRole('t1', 'guest', { permissions: [] }))
      .resolves.toBeDefined();
  });

  it('refuses to delete a system role', async () => {
    await expect(deleteRole('t1', 'guest'))
      .rejects.toMatchObject({ code: ROLE_ERRORS.SYSTEM_LOCKED });
  });

  it('refuses to delete a role in use without a replacement', async () => {
    await expect(deleteRole('t1', 'qa-lead'))
      .rejects.toMatchObject({ code: ROLE_ERRORS.IN_USE });
  });

  it('reassigns holders when a replacement is given', async () => {
    await deleteRole('t1', 'qa-lead', { replacementRoleKey: 'tester' });
    expect(users.reassignRole).toHaveBeenCalledWith('t1', 'qa-lead', 'tester');
  });

  it('rejects a replacement role that does not exist', async () => {
    await expect(deleteRole('t1', 'qa-lead', { replacementRoleKey: 'nope' }))
      .rejects.toMatchObject({ code: ROLE_ERRORS.REPLACEMENT_NOT_FOUND });
  });

  it('rejects a role being reassigned onto itself', async () => {
    await expect(deleteRole('t1', 'qa-lead', { replacementRoleKey: 'qa-lead' }))
      .rejects.toMatchObject({ code: ROLE_ERRORS.SELF_REPLACEMENT });
  });

  it('rejects a duplicate key', async () => {
    await expect(createRole('t1', { key: 'tester', name: 'X', permissions: [] }))
      .rejects.toMatchObject({ code: ROLE_ERRORS.KEY_TAKEN });
  });

  it('invalidates the permission cache for the tenant after an update', async () => {
    await updateRole('t1', 'guest', { permissions: [] });
    expect(resolver.invalidateTenant).toHaveBeenCalledWith('t1');
  });

  // R10: a delete + reassign can strip settings.manage from the tenant just
  // as surely as an edit can — e.g. admin loses it (fine, a custom role still
  // holds it), then that custom role is deleted and its holders reassigned to
  // one that doesn't. Invariant 1 must therefore also guard delete.
  describe('invariant 1 on delete', () => {
    it('rejects deleting the last settings.manage-holding role when the replacement lacks it', async () => {
      // admin no longer holds settings.manage — 'owner' is the sole holder
      store.get('admin')!.setPermissions([]);
      counts.admin = 0;
      store.set('owner', role({ key: 'owner', permissions: [Permission.SETTINGS_MANAGE] }));
      counts.owner = 1;

      await expect(deleteRole('t1', 'owner', { replacementRoleKey: 'tester' }))
        .rejects.toMatchObject({ code: ROLE_ERRORS.LAST_ADMIN });
    });

    it('allows deleting a settings.manage-holding role while another still holds it', async () => {
      // admin (fixture default) still holds settings.manage with a holder
      store.set('owner', role({ key: 'owner', permissions: [Permission.SETTINGS_MANAGE] }));
      counts.owner = 1;

      await expect(deleteRole('t1', 'owner', { replacementRoleKey: 'tester' }))
        .resolves.toBeUndefined();
    });

    it('allows deleting a settings.manage-holding role that has zero holders', async () => {
      // removing an unused role cannot lock anyone out; admin is untouched
      store.set('owner', role({ key: 'owner', permissions: [Permission.SETTINGS_MANAGE] }));
      counts.owner = 0;

      await expect(deleteRole('t1', 'owner')).resolves.toBeUndefined();
    });

    it('allows deleting when the reassignment target already holds settings.manage', async () => {
      store.set('owner', role({ key: 'owner', permissions: [Permission.SETTINGS_MANAGE] }));
      counts.owner = 2;

      await expect(deleteRole('t1', 'owner', { replacementRoleKey: 'admin' }))
        .resolves.toBeUndefined();
      expect(users.reassignRole).toHaveBeenCalledWith('t1', 'owner', 'admin');
    });

    it('rejects deleting the last settings.manage-holding role even with zero holders', async () => {
      // 'owner' is the sole holder of settings.manage and has no members —
      // deleting it needs no replacementRoleKey (nothing to reassign), but it
      // is still the last place the permission exists, so it must be blocked.
      store.get('admin')!.setPermissions([]);
      counts.admin = 0;
      store.set('owner', role({ key: 'owner', permissions: [Permission.SETTINGS_MANAGE] }));
      counts.owner = 0;

      await expect(deleteRole('t1', 'owner'))
        .rejects.toMatchObject({ code: ROLE_ERRORS.LAST_ADMIN });
    });
  });
});
