import { Permission } from '@core/interfaces';
import { UniqueEntityID } from '@core/domain';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { RoleErrorCode, RoleUseCaseError } from '@application/roles/domain/role-error-codes';
import { CreateUserUseCase } from './create-user.use-case';
import { DeleteUserUseCase } from './delete-user.use-case';
import { ResetUserPasswordUseCase } from './reset-user-password.use-case';
import { SetUserActiveUseCase } from './set-user-active.use-case';
import { UpdateUserUseCase } from './update-user.use-case';
import { UserEntity } from '../domain/entities/user.entity';

/**
 * The reach rule on people, not just roles (QA 18/10, R1–R4).
 *
 * `user.manage` used to be a key to every account above it: a custom "Ops" role
 * holding it — but not the admin's other permissions — could create an admin
 * account, reset an admin's password and sign in as them, or suspend and delete
 * people stronger than itself. Only moving someone between roles was checked.
 */
const OPS = [Permission.USER_MANAGE, Permission.USER_READ, Permission.TEAM_READ];
const ADMIN = Object.values(Permission);

const role = (key: string, permissions: readonly string[]) =>
  RoleEntity.create({
    tenantId: 't1',
    key,
    name: key,
    description: '',
    permissions: [...permissions],
    isSystem: key === 'admin',
    order: 0,
  });

const ROLES = [role('admin', ADMIN), role('ops', OPS), role('viewer', [Permission.TEAM_READ]), role('tester', [Permission.DOC_READ])];

const person = (id: string, roleKey: string) =>
  UserEntity.create(
    { tenantId: 't1', email: `${id}@acme.co`, name: id, passwordHash: 'x', role: roleKey },
    new UniqueEntityID(id),
  ).getValue();

/** The caller is `ops` (OPS) unless the test says otherwise. */
function deps(actorPermissions: readonly string[] = OPS, target = person('target', 'admin')) {
  const users = {
    findById: jest.fn(async (id: string) => (id === target.id.toString() ? target : null)),
    existsByEmail: jest.fn(async () => false),
    save: jest.fn(async () => undefined),
    update: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
  };
  const roles = {
    findByTenant: jest.fn(async () => ROLES),
    findByKey: jest.fn(async (_t: string, key: string) => ROLES.find((r) => r.key === key) ?? null),
  };
  const resolver = {
    permissionsFor: jest.fn(async () => new Set(actorPermissions)),
    invalidateUser: jest.fn(),
    invalidateTenant: jest.fn(),
  };
  // Plenty of admins: these tests are about reach, not the last-admin rule.
  const permissionUsers = {
    countByRoleKey: jest.fn(async () => 5),
    countAllByRoleKey: jest.fn(async () => 5),
  };
  const activity = { execute: jest.fn(async () => undefined) };
  const password = { hash: jest.fn(async () => 'hashed') };
  return { users, roles, resolver, permissionUsers, activity, password, target };
}

const refusedWith = (code: string) =>
  expect.objectContaining({ name: 'RoleUseCaseError', code }) as unknown as RoleUseCaseError;

describe('CreateUserUseCase — the new account holds nothing the caller does not', () => {
  const make = (d: ReturnType<typeof deps>) =>
    new CreateUserUseCase(d.users as never, d.password as never, d.roles as never, d.resolver as never);

  it('refuses an Ops creating an admin account', async () => {
    const d = deps();
    await expect(
      make(d).execute({
        tenantId: 't1',
        actorUserId: 'ops-1',
        dto: { name: 'X', email: 'x@acme.co', password: 'secret123', role: 'admin' },
      }),
    ).rejects.toEqual(refusedWith(RoleErrorCode.ESCALATION));
    expect(d.users.save).not.toHaveBeenCalled();
  });

  it('checks the default role too, when none is given', async () => {
    const d = deps([Permission.USER_MANAGE]);
    await expect(
      make(d).execute({
        tenantId: 't1',
        actorUserId: 'ops-1',
        dto: { name: 'X', email: 'x@acme.co', password: 'secret123' },
      }),
    ).rejects.toEqual(refusedWith(RoleErrorCode.ESCALATION));
  });

  it('lets an Ops add someone on a role within its own permissions', async () => {
    const d = deps();
    const result = await make(d).execute({
      tenantId: 't1',
      actorUserId: 'ops-1',
      dto: { name: 'X', email: 'x@acme.co', password: 'secret123', role: 'viewer' },
    });
    expect(result.isSuccess).toBe(true);
  });
});

describe('ResetUserPasswordUseCase — no taking over a stronger account', () => {
  const make = (d: ReturnType<typeof deps>) =>
    new ResetUserPasswordUseCase(d.users as never, d.password as never, d.roles as never, d.resolver as never);

  it("refuses an Ops resetting an admin's password", async () => {
    const d = deps();
    await expect(
      make(d).execute({ id: 'target', tenantId: 't1', actorUserId: 'ops-1', dto: { newPassword: 'pwned123' } }),
    ).rejects.toEqual(refusedWith(RoleErrorCode.OUT_OF_REACH));
    expect(d.users.update).not.toHaveBeenCalled();
  });

  it('lets an Ops reset someone weaker', async () => {
    const d = deps(OPS, person('target', 'viewer'));
    const result = await make(d).execute({
      id: 'target',
      tenantId: 't1',
      actorUserId: 'ops-1',
      dto: { newPassword: 'fresh1234' },
    });
    expect(result.isSuccess).toBe(true);
  });

  it('lets an admin reset anyone', async () => {
    const d = deps(ADMIN);
    const result = await make(d).execute({
      id: 'target',
      tenantId: 't1',
      actorUserId: 'admin-2',
      dto: { newPassword: 'fresh1234' },
    });
    expect(result.isSuccess).toBe(true);
  });
});

describe('SetUserActiveUseCase — no suspending, or restoring, someone stronger', () => {
  const make = (d: ReturnType<typeof deps>) =>
    new SetUserActiveUseCase(
      d.users as never,
      d.roles as never,
      d.permissionUsers as never,
      d.resolver as never,
      d.activity as never,
    );

  it('refuses an Ops suspending an admin', async () => {
    const d = deps();
    await expect(
      make(d).execute({ id: 'target', tenantId: 't1', active: false, actingUserId: 'ops-1' }),
    ).rejects.toEqual(refusedWith(RoleErrorCode.OUT_OF_REACH));
    expect(d.users.update).not.toHaveBeenCalled();
  });

  it('refuses an Ops reactivating a suspended admin', async () => {
    const target = person('target', 'admin');
    target.setActive(false);
    const d = deps(OPS, target);
    await expect(
      make(d).execute({ id: 'target', tenantId: 't1', active: true, actingUserId: 'ops-1' }),
    ).rejects.toEqual(refusedWith(RoleErrorCode.OUT_OF_REACH));
  });

  it('lets an Ops suspend someone weaker', async () => {
    const d = deps(OPS, person('target', 'viewer'));
    const result = await make(d).execute({ id: 'target', tenantId: 't1', active: false, actingUserId: 'ops-1' });
    expect(result.isSuccess).toBe(true);
  });
});

describe('DeleteUserUseCase — no deleting someone stronger', () => {
  const make = (d: ReturnType<typeof deps>) =>
    new DeleteUserUseCase(d.users as never, d.roles as never, d.permissionUsers as never, d.resolver as never);

  it('refuses an Ops deleting an admin', async () => {
    const d = deps();
    await expect(make(d).execute({ id: 'target', tenantId: 't1', actingUserId: 'ops-1' })).rejects.toEqual(
      refusedWith(RoleErrorCode.OUT_OF_REACH),
    );
    expect(d.users.delete).not.toHaveBeenCalled();
  });

  it('lets an Ops delete someone weaker', async () => {
    const d = deps(OPS, person('target', 'viewer'));
    const result = await make(d).execute({ id: 'target', tenantId: 't1', actingUserId: 'ops-1' });
    expect(result.isSuccess).toBe(true);
  });
});

describe('UpdateUserUseCase — your own role is not yours to change', () => {
  it('refuses an admin changing their own role, even with another admin present', async () => {
    const d = deps(ADMIN, person('me', 'admin'));
    const subject = new UpdateUserUseCase(
      d.users as never,
      d.roles as never,
      d.resolver as never,
      d.permissionUsers as never,
      d.activity as never,
    );
    await expect(
      subject.execute({ id: 'me', tenantId: 't1', dto: { role: 'viewer' }, actor: { id: 'me', name: 'Me' } }),
    ).rejects.toEqual(refusedWith(RoleErrorCode.SELF_CHANGE));
    expect(d.users.update).not.toHaveBeenCalled();
  });

  it('still lets you rename yourself', async () => {
    const d = deps(ADMIN, person('me', 'admin'));
    const subject = new UpdateUserUseCase(
      d.users as never,
      d.roles as never,
      d.resolver as never,
      d.permissionUsers as never,
      d.activity as never,
    );
    const result = await subject.execute({
      id: 'me',
      tenantId: 't1',
      dto: { name: 'New name', role: 'admin' },
      actor: { id: 'me', name: 'Me' },
    });
    expect(result.isSuccess).toBe(true);
  });
});
