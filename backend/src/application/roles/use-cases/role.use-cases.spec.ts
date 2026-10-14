import { Permission } from '@core/interfaces';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository } from '../repositories/role.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { ROLE_ERRORS } from '../domain/role-error-codes';
import {
  CreateRoleUseCase,
  DeleteRoleUseCase,
  ListRolesUseCase,
  UpdateRoleUseCase,
} from './role.use-cases';

function makeRole(overrides: Partial<{
  key: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  order: number;
}> = {}): RoleEntity {
  return RoleEntity.create({
    tenantId: 't1',
    key: overrides.key ?? 'admin',
    name: overrides.name ?? 'Admin',
    description: overrides.description ?? '',
    permissions: overrides.permissions ?? [Permission.SETTINGS_MANAGE],
    isSystem: overrides.isSystem ?? true,
    order: overrides.order ?? 0,
  });
}

function repoStub(): IRoleRepository & { store: Map<string, RoleEntity> } {
  const store = new Map<string, RoleEntity>();
  return {
    store,
    findByTenant: jest.fn(async () => [...store.values()]),
    findByKey: jest.fn(async (_t: string, k: string) => store.get(k) ?? null),
    save: jest.fn(async (r: RoleEntity) => { store.set(r.key, r); return r; }),
    delete: jest.fn(async (_t: string, k: string) => { store.delete(k); }),
  };
}

function usersStub(counts: Record<string, number> = {}): IPermissionUserPort {
  return {
    findRoleKey: jest.fn(async () => null),
    countByRoleKey: jest.fn(async (_t: string, key: string) => counts[key] ?? 0),
    countAllByRoleKey: jest.fn(async (_t: string, key: string) => counts[key] ?? 0),
    reassignRole: jest.fn(async () => undefined),
  };
}

function resolverStub() {
  // Holds everything: these rows test other invariants, so the escalation
  // check must not be what refuses them.
  return {
    invalidateTenant: jest.fn(),
    invalidateUser: jest.fn(),
    permissionsFor: jest.fn(async () => new Set<string>(Object.values(Permission))),
  } as any;
}

describe('ListRolesUseCase', () => {
  it('returns every tenant role with its holder count', async () => {
    const repo = repoStub();
    repo.store.set('admin', makeRole({ key: 'admin' }));
    repo.store.set('guest', makeRole({ key: 'guest', isSystem: true, permissions: [] }));
    const users = usersStub({ admin: 3, guest: 0 });

    const dtos = await new ListRolesUseCase(repo, users).execute({ tenantId: 't1' });

    expect(dtos).toHaveLength(2);
    const admin = dtos.find((d) => d.key === 'admin')!;
    expect(admin.userCount).toBe(3);
    expect(admin.isDeletable).toBe(false);
  });
});

describe('CreateRoleUseCase', () => {
  it('creates a non-system role with zero holders', async () => {
    const repo = repoStub();
    const resolver = resolverStub();
    const uc = new CreateRoleUseCase(repo, resolver, { execute: jest.fn(async () => undefined) } as any);

    const dto = await uc.execute({
      tenantId: 't1',
      actorUserId: 'actor',
        actorName: 'Actor',
      dto: { key: 'owner', name: 'Owner', permissions: [Permission.SETTINGS_MANAGE] },
    });

    expect(dto.key).toBe('owner');
    expect(dto.isSystem).toBe(false);
    expect(dto.isDeletable).toBe(true);
    expect(dto.userCount).toBe(0);
    expect(resolver.invalidateTenant).toHaveBeenCalledWith('t1');
  });

  it('rejects an invalid key with the mapped entity error (R3)', async () => {
    const repo = repoStub();
    const uc = new CreateRoleUseCase(repo, resolverStub(), { execute: jest.fn(async () => undefined) } as any);

    await expect(
      uc.execute({ actorUserId: 'actor',
        actorName: 'Actor', tenantId: 't1', dto: { key: 'BAD KEY', name: 'X', permissions: [] } }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.KEY_INVALID });
  });

  it('rejects an empty name with the mapped entity error (R3)', async () => {
    const repo = repoStub();
    const uc = new CreateRoleUseCase(repo, resolverStub(), { execute: jest.fn(async () => undefined) } as any);

    await expect(
      uc.execute({ actorUserId: 'actor',
        actorName: 'Actor', tenantId: 't1', dto: { key: 'owner', name: '   ', permissions: [] } }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.NAME_REQUIRED });
  });

  it('rejects an unknown permission with the mapped entity error (R3)', async () => {
    const repo = repoStub();
    const uc = new CreateRoleUseCase(repo, resolverStub(), { execute: jest.fn(async () => undefined) } as any);

    await expect(
      uc.execute({
        tenantId: 't1',
        actorUserId: 'actor',
        actorName: 'Actor',
        dto: { key: 'owner', name: 'Owner', permissions: ['not.a.permission'] },
      }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.UNKNOWN_PERMISSION });
  });
});

describe('UpdateRoleUseCase', () => {
  it('rejects a rename to an empty name with the mapped entity error (R3)', async () => {
    const repo = repoStub();
    repo.store.set('admin', makeRole({ key: 'admin' }));
    const users = usersStub({ admin: 1 });
    const uc = new UpdateRoleUseCase(repo, users, resolverStub(), { execute: jest.fn(async () => undefined) } as any);

    await expect(
      uc.execute({ actorUserId: 'actor',
        actorName: 'Actor', tenantId: 't1', key: 'admin', dto: { name: '' } }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.NAME_REQUIRED });
  });

  it('returns a 404-shaped rejection for an unknown key', async () => {
    const repo = repoStub();
    const users = usersStub();
    const uc = new UpdateRoleUseCase(repo, users, resolverStub(), { execute: jest.fn(async () => undefined) } as any);

    await expect(
      uc.execute({ actorUserId: 'actor',
        actorName: 'Actor', tenantId: 't1', key: 'nope', dto: { name: 'X' } }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.NOT_FOUND });
  });
});

describe('DeleteRoleUseCase', () => {
  it('returns a 404-shaped rejection for an unknown key', async () => {
    const repo = repoStub();
    const uc = new DeleteRoleUseCase(repo, usersStub(), resolverStub(), { execute: jest.fn(async () => undefined) } as any);

    await expect(
      uc.execute({ actorUserId: 'actor', actorName: 'Actor', tenantId: 't1', key: 'nope' }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.NOT_FOUND });
  });

  it('deletes a non-system role with no holders outright', async () => {
    const repo = repoStub();
    // 'admin' still holds settings.manage with a holder, so deleting the
    // unrelated, permission-less 'owner' role cannot trip invariant 1.
    repo.store.set('admin', makeRole({ key: 'admin' }));
    repo.store.set('owner', makeRole({ key: 'owner', isSystem: false, permissions: [] }));
    const resolver = resolverStub();
    const uc = new DeleteRoleUseCase(repo, usersStub({ admin: 1, owner: 0 }), resolver, { execute: jest.fn(async () => undefined) } as any);

    await uc.execute({ actorUserId: 'actor', actorName: 'Actor', tenantId: 't1', key: 'owner' });

    expect(repo.store.has('owner')).toBe(false);
    expect(resolver.invalidateTenant).toHaveBeenCalledWith('t1');
  });
});
