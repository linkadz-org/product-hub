import { Permission } from '@core/interfaces';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository } from '../repositories/role.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { ROLE_ERRORS } from '../domain/role-error-codes';
import { CreateRoleDto, UpdateRoleDto } from '../dtos/role.dtos';
import { CreateRoleUseCase, UpdateRoleUseCase } from './role.use-cases';

/**
 * `settings.manage` is a single switch that gates the whole Roles screen, and
 * nothing stopped its holder editing the role they themselves hold. So the
 * 44-permission catalogue described two tiers of trust, not forty-four: anyone
 * who could reach Settings → Roles could tick every box onto their own role
 * and hold everything a moment later.
 *
 * The invariant that closes it is broader than "don't edit your own role", and
 * simpler to reason about: **nobody may grant a permission they do not hold.**
 *
 *  - It blocks the direct path (adding to your own role).
 *  - It also blocks the indirect one — building a more powerful role for
 *    someone else, which "don't edit your own role" would have allowed.
 *  - It never looks at a role *key*, so it cannot drift the way a rule keyed
 *    on the name `admin` would.
 *
 * Removing a permission is always allowed, including from your own role:
 * giving up access needs no privilege.
 */
function role(
  overrides: Partial<{ key: string; permissions: string[]; isSystem: boolean }> = {},
): RoleEntity {
  return RoleEntity.create({
    tenantId: 't1',
    key: overrides.key ?? 'ops',
    name: overrides.key ?? 'Ops',
    description: '',
    permissions: overrides.permissions ?? [],
    isSystem: overrides.isSystem ?? false,
    order: 0,
  });
}

describe('nobody may grant a permission they do not hold', () => {
  /** An "Ops" role: can reach Settings → Roles, and holds nothing else. */
  const OPS_HOLDS = [Permission.SETTINGS_MANAGE];

  let store: Map<string, RoleEntity>;
  let repo: IRoleRepository;
  let users: IPermissionUserPort;
  let resolver: {
    invalidateTenant: jest.Mock;
    invalidateUser: jest.Mock;
    permissionsFor: jest.Mock;
  };

  let updateRole: (key: string, dto: UpdateRoleDto, actorUserId?: string) => Promise<unknown>;
  let createRole: (dto: CreateRoleDto, actorUserId?: string) => Promise<unknown>;

  beforeEach(() => {
    store = new Map<string, RoleEntity>([
      // Holds settings.manage so stripping it elsewhere never trips the
      // last-admin guard — this spec is about escalation, not lockout.
      ['admin', role({ key: 'admin', isSystem: true, permissions: [Permission.SETTINGS_MANAGE] })],
      ['ops', role({ key: 'ops', permissions: [...OPS_HOLDS] })],
      ['other', role({ key: 'other', permissions: [] })],
    ]);

    repo = {
      findByTenant: jest.fn(async () => [...store.values()]),
      findByKey: jest.fn(async (_t: string, k: string) => store.get(k) ?? null),
      save: jest.fn(async (r: RoleEntity) => {
        store.set(r.key, r);
        return r;
      }),
      delete: jest.fn(async () => undefined),
    };
    users = {
      findRoleKey: jest.fn(async () => 'ops'),
      // admin keeps a holder so the lockout guard stays satisfied
      countByRoleKey: jest.fn(async (_t: string, key: string) => (key === 'admin' ? 1 : 1)),
      countAllByRoleKey: jest.fn(async (_t: string, key: string) => (key === 'admin' ? 1 : 1)),
      reassignRole: jest.fn(async () => undefined),
    };
    resolver = {
      invalidateTenant: jest.fn(),
      invalidateUser: jest.fn(),
      permissionsFor: jest.fn(async () => new Set<string>(OPS_HOLDS)),
    };

    updateRole = (key, dto, actorUserId = 'ops-user') =>
      new UpdateRoleUseCase(repo, users, resolver as any, { execute: jest.fn(async () => undefined) } as any).execute({
        tenantId: 't1',
        actorUserId,
        actorName: 'Actor',
        key,
        dto,
      });
    createRole = (dto, actorUserId = 'ops-user') =>
      new CreateRoleUseCase(repo, resolver as any, { execute: jest.fn(async () => undefined) } as any).execute({
        tenantId: 't1',
        actorUserId,
        actorName: 'Actor',
        dto,
      });
  });

  it('refuses to add a permission to the caller’s own role', async () => {
    await expect(
      updateRole('ops', { permissions: [...OPS_HOLDS, Permission.USER_MANAGE] }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.ESCALATION });
  });

  it('refuses to add a permission to somebody else’s role', async () => {
    await expect(
      updateRole('other', { permissions: [Permission.ISSUE_DELETE] }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.ESCALATION });
  });

  it('refuses to create a role holding more than the caller does', async () => {
    await expect(
      createRole({ key: 'super', name: 'Super', permissions: [Permission.ACCESS_AUDIT_ALL] }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.ESCALATION });
  });

  it('names the permission it refused, so the error is actionable', async () => {
    await expect(
      updateRole('other', { permissions: [Permission.USER_MANAGE] }),
    ).rejects.toThrow(/user\.manage/);
  });

  it('allows granting a permission the caller does hold', async () => {
    await expect(
      updateRole('other', { permissions: [Permission.SETTINGS_MANAGE] }),
    ).resolves.toBeDefined();
  });

  it('allows removing a permission from the caller’s own role', async () => {
    store.set('ops', role({ key: 'ops', permissions: [...OPS_HOLDS, Permission.USER_MANAGE] }));
    // The caller holds their own role's permissions — the resolver says so too.
    resolver.permissionsFor.mockResolvedValue(new Set<string>([...OPS_HOLDS, Permission.USER_MANAGE]));
    await expect(updateRole('ops', { permissions: [...OPS_HOLDS] })).resolves.toBeDefined();
  });

  it('allows an edit that touches no permission at all', async () => {
    await expect(updateRole('ops', { name: 'Operations' })).resolves.toBeDefined();
  });

  it('lets a full admin grant anything', async () => {
    resolver.permissionsFor.mockResolvedValue(new Set<string>(Object.values(Permission)));
    await expect(
      updateRole('other', { permissions: [Permission.ACCESS_AUDIT_ALL] }),
    ).resolves.toBeDefined();
  });

  it('resolves the caller’s permissions from the database, not from a token', async () => {
    await updateRole('other', { permissions: [Permission.SETTINGS_MANAGE] }, 'someone');
    expect(resolver.permissionsFor).toHaveBeenCalledWith('t1', 'someone');
  });

  /**
   * A permission the catalogue has never heard of must not slip through on the
   * grounds that the caller does not hold it either — that is a different
   * error (`UNKNOWN_PERMISSION`, raised by `RoleEntity`), and conflating the
   * two would report a typo as an escalation attempt.
   */
  it('reports an unknown permission as unknown, not as escalation', async () => {
    await expect(
      updateRole('other', { permissions: ['doc.write.evil'] as never }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.UNKNOWN_PERMISSION });
  });
});
