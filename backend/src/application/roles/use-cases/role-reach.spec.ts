import { Permission } from '@core/interfaces';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository } from '../repositories/role.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { ROLE_ERRORS } from '../domain/role-error-codes';
import { DeleteRoleUseCase, ListRolesUseCase, UpdateRoleUseCase } from './role.use-cases';

/**
 * "Nobody may grant a permission they do not hold" only gated *adding*. QA on
 * 2026-10-14 showed the other half: an Ops role holding `settings.manage` and
 * little else stripped `admin` down to one permission, and the real admin could
 * not put it back — the grant rule now refused *them*. The workspace was
 * unrecoverable without running the seed migration on the server.
 *
 * The rule that closes it: **you may only change a role that sits within your
 * own reach** — every permission it holds, you hold. That covers removing,
 * renaming and deleting, and it covers where a delete sends the role's members:
 * moving them onto a role you could not have granted is the same escalation by
 * another route.
 */
function role(key: string, permissions: string[], isSystem = false): RoleEntity {
  return RoleEntity.create({
    tenantId: 't1',
    key,
    name: key,
    description: '',
    permissions,
    isSystem,
    order: 0,
  });
}

const OPS_HOLDS = [Permission.SETTINGS_MANAGE, Permission.USER_READ];
const ADMIN_HOLDS = [...OPS_HOLDS, Permission.ISSUE_DELETE_BUG, Permission.USER_MANAGE];

describe('a role outside the caller’s reach cannot be changed', () => {
  let store: Map<string, RoleEntity>;
  let repo: IRoleRepository;
  let users: IPermissionUserPort;
  let resolver: { invalidateTenant: jest.Mock; invalidateUser: jest.Mock; permissionsFor: jest.Mock };
  const activity = { execute: jest.fn(async () => undefined) } as any;

  beforeEach(() => {
    store = new Map<string, RoleEntity>([
      ['admin', role('admin', ADMIN_HOLDS, true)],
      ['ops', role('ops', OPS_HOLDS)],
      ['contractor', role('contractor', [Permission.ISSUE_READ_TASK])],
      ['viewer', role('viewer', [Permission.USER_READ])],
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
      countByRoleKey: jest.fn(async () => 1),
      countAllByRoleKey: jest.fn(async () => 1),
      reassignRole: jest.fn(async () => undefined),
    };
    resolver = {
      invalidateTenant: jest.fn(),
      invalidateUser: jest.fn(),
      permissionsFor: jest.fn(async () => new Set<string>(OPS_HOLDS)),
    };
  });

  const update = (key: string, dto: object) =>
    new UpdateRoleUseCase(repo, users, resolver as any, activity).execute({
      tenantId: 't1',
      actorUserId: 'ops-user',
      actorName: 'Ops',
      key,
      dto,
    });
  const remove = (key: string, replacementRoleKey?: string) =>
    new DeleteRoleUseCase(repo, users, resolver as any, activity).execute({
      tenantId: 't1',
      actorUserId: 'ops-user',
      actorName: 'Ops',
      key,
      dto: replacementRoleKey ? { replacementRoleKey } : undefined,
    });

  it('refuses to strip permissions from a role holding more than the caller', async () => {
    await expect(update('admin', { permissions: [Permission.SETTINGS_MANAGE] })).rejects.toMatchObject({
      code: ROLE_ERRORS.OUT_OF_REACH,
    });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('refuses even a rename of a role holding more than the caller', async () => {
    await expect(update('admin', { name: 'Boss' })).rejects.toMatchObject({
      code: ROLE_ERRORS.OUT_OF_REACH,
    });
  });

  it('names what the caller is missing, so the error is actionable', async () => {
    await expect(update('admin', { name: 'Boss' })).rejects.toThrow(/issue\.delete\.bug/);
  });

  it('still lets the caller edit a role inside their reach', async () => {
    await expect(update('viewer', { permissions: [] })).resolves.toBeDefined();
  });

  it('refuses to delete a role holding more than the caller', async () => {
    await expect(remove('contractor', 'viewer')).rejects.toMatchObject({ code: ROLE_ERRORS.OUT_OF_REACH });
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('refuses to move a deleted role’s members onto a role the caller could not grant', async () => {
    store.set('temp', role('temp', [Permission.USER_READ]));
    await expect(remove('temp', 'admin')).rejects.toMatchObject({ code: ROLE_ERRORS.ESCALATION });
    expect(users.reassignRole).not.toHaveBeenCalled();
  });

  it('allows a delete when both the role and its replacement are within reach', async () => {
    store.set('temp', role('temp', [Permission.USER_READ]));
    await expect(remove('temp', 'viewer')).resolves.toBeUndefined();
  });
});

describe('suspended members still count as holding a role', () => {
  let store: Map<string, RoleEntity>;
  let repo: IRoleRepository;
  let users: IPermissionUserPort;
  const resolver = {
    invalidateTenant: jest.fn(),
    invalidateUser: jest.fn(),
    permissionsFor: jest.fn(async () => new Set<string>(Object.values(Permission))),
  };
  const activity = { execute: jest.fn(async () => undefined) } as any;

  beforeEach(() => {
    store = new Map<string, RoleEntity>([
      ['admin', role('admin', [Permission.SETTINGS_MANAGE], true)],
      ['contractor', role('contractor', [Permission.ISSUE_READ_TASK])],
    ]);
    repo = {
      findByTenant: jest.fn(async () => [...store.values()]),
      findByKey: jest.fn(async (_t: string, k: string) => store.get(k) ?? null),
      save: jest.fn(),
      delete: jest.fn(async () => undefined),
    };
    // The only holder of `contractor` is suspended: no *active* holders, one holder.
    users = {
      findRoleKey: jest.fn(),
      countByRoleKey: jest.fn(async (_t: string, k: string) => (k === 'admin' ? 1 : 0)),
      countAllByRoleKey: jest.fn(async (_t: string, k: string) => (k === 'admin' ? 1 : 1)),
      reassignRole: jest.fn(async () => undefined),
    };
  });

  it('refuses to delete a role whose only holder is suspended without a replacement', async () => {
    await expect(
      new DeleteRoleUseCase(repo, users, resolver as any, activity).execute({
        tenantId: 't1',
        actorUserId: 'a',
        actorName: 'A',
        key: 'contractor',
      }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.IN_USE });
  });

  it('moves the suspended holder when a replacement is given', async () => {
    await new DeleteRoleUseCase(repo, users, resolver as any, activity).execute({
      tenantId: 't1',
      actorUserId: 'a',
      actorName: 'A',
      key: 'contractor',
      dto: { replacementRoleKey: 'admin' },
    });
    expect(users.reassignRole).toHaveBeenCalledWith('t1', 'contractor', 'admin');
  });

  it('reports the suspended holder in the role list’s member count', async () => {
    const list = await new ListRolesUseCase(repo, users).execute({ tenantId: 't1' });
    expect(list.find((r) => r.key === 'contractor')?.userCount).toBe(1);
  });
});
