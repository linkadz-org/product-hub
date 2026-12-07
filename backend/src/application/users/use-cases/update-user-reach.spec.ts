import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { UniqueEntityID } from '@core/domain';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { IRoleRepository } from '@application/roles/repositories/role.repository';
import { ROLE_ERRORS } from '@application/roles/domain/role-error-codes';
import { UpdateUserUseCase } from './update-user.use-case';
import { IUserRepository } from '../repositories/user.repository';
import { UserEntity } from '../domain/entities/user.entity';

/**
 * Putting someone on a role is granting them what it holds, and taking them
 * off one is changing access you may not have. Both are judged by the same
 * reach rule the Roles screen uses: a `user.manage` holder who lacks what
 * `admin` holds can neither promote someone to `admin` nor demote an admin.
 */
const role = (key: string, permissions: string[]) =>
  RoleEntity.create({ tenantId: 't1', key, name: key, description: '', permissions, isSystem: false, order: 0 });

const MANAGER_HOLDS = [Permission.USER_MANAGE, Permission.USER_READ, Permission.ISSUE_READ_TASK];

function build(currentRole: string) {
  const roles = [
    role('admin', [Permission.SETTINGS_MANAGE, ...MANAGER_HOLDS]),
    role('manager', MANAGER_HOLDS),
    role('viewer', [Permission.ISSUE_READ_TASK]),
  ];
  const user = UserEntity.create(
    { tenantId: 't1', email: 'x@y.co', name: 'X', passwordHash: 'h', role: currentRole },
    new UniqueEntityID('u1'),
  ).getValue();
  const users = {
    findById: jest.fn(async () => user),
    update: jest.fn(async () => undefined),
  } as unknown as jest.Mocked<IUserRepository>;
  const roleRepo = {
    findByTenant: jest.fn(async () => roles),
    findByKey: jest.fn(async (_t: string, k: string) => roles.find((r) => r.key === k) ?? null),
  } as unknown as jest.Mocked<IRoleRepository>;
  const port: IPermissionUserPort = {
    findRoleKey: jest.fn(),
    countByRoleKey: jest.fn(async () => 2),
    countAllByRoleKey: jest.fn(async () => 2),
    reassignRole: jest.fn(),
  };
  const resolver = {
    invalidateUser: jest.fn(),
    invalidateTenant: jest.fn(),
    permissionsFor: jest.fn(async () => new Set<string>(MANAGER_HOLDS)),
  } as unknown as PermissionResolver;
  const useCase = new UpdateUserUseCase(users, roleRepo, resolver, port, {
    execute: jest.fn(async () => undefined),
  } as any);
  return { useCase, users };
}

const actor = { id: 'manager-user', name: 'M' };

describe('UpdateUserUseCase — role assignment stays within the caller’s reach', () => {
  it('refuses to put someone on a role holding more than the caller', async () => {
    const { useCase, users } = build('viewer');
    await expect(
      useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'admin' }, actor }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.ESCALATION });
    expect(users.update).not.toHaveBeenCalled();
  });

  it('refuses to move someone off a role holding more than the caller', async () => {
    const { useCase } = build('admin');
    await expect(
      useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'viewer' }, actor }),
    ).rejects.toMatchObject({ code: ROLE_ERRORS.OUT_OF_REACH });
  });

  it('allows moving someone between roles inside the caller’s reach', async () => {
    const { useCase } = build('viewer');
    const result = await useCase.execute({ id: 'u1', tenantId: 't1', dto: { role: 'manager' }, actor });
    expect(result.isSuccess).toBe(true);
  });

  it('lets a rename through without judging roles at all', async () => {
    const { useCase } = build('admin');
    const result = await useCase.execute({ id: 'u1', tenantId: 't1', dto: { name: 'Y' }, actor });
    expect(result.isSuccess).toBe(true);
  });
});
