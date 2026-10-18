import { CreateUserUseCase } from './create-user.use-case';
import { UpdateUserUseCase } from './update-user.use-case';
import { GetUsersUseCase } from './get-users.use-case';
import { IUserRepository } from '../repositories/user.repository';
import { UserEntity } from '../domain/entities/user.entity';
import { CreateUserDto } from '../dtos/create-user.dto';
import { UpdateUserDto } from '../dtos/update-user.dto';
import { QueryUserDto } from '../dtos/query-user.dto';
import { PasswordService } from '@module-shared/services/password.service';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { UniqueEntityID } from '@core/domain';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { IRoleRepository } from '@application/roles/repositories/role.repository';
import { roleErrorBody } from '@application/roles/domain/role-error-codes';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { Permission } from '@core/interfaces';

/** A tenant-scoped role, same shape `EnsureDefaultRolesUseCase` would create. */
function role(tenantId: string, key: string, permissions: Permission[] = []): RoleEntity {
  return RoleEntity.create({
    tenantId,
    key,
    name: key,
    description: '',
    permissions,
    isSystem: false,
    order: 99,
  });
}

/** In-memory `IRoleRepository`, tenant-scoped like the real one. */
function roleRepoStub(): jest.Mocked<IRoleRepository> {
  const store = new Map<string, RoleEntity>();
  return {
    findByTenant: jest.fn(async (tenantId: string) =>
      [...store.values()].filter((r) => r.tenantId === tenantId),
    ),
    findByKey: jest.fn(async (tenantId: string, key: string) => {
      const found = store.get(key);
      return found && found.tenantId === tenantId ? found : null;
    }),
    save: jest.fn(async (r: RoleEntity) => {
      store.set(r.key, r);
      return r;
    }),
    delete: jest.fn(async (_tenantId: string, key: string) => {
      store.delete(key);
    }),
  } as unknown as jest.Mocked<IRoleRepository>;
}

/** `IPermissionUserPort` stub backed by the same in-memory user store the
 *  use case reads/writes through `IUserRepository` — so a role's live holder
 *  count always reflects whatever the test has actually done to `users`,
 *  the same way the real Mongo-backed port would. */
function permissionUsersStub(store: Map<string, UserEntity>): jest.Mocked<IPermissionUserPort> {
  return {
    findRoleKey: jest.fn(),
    countByRoleKey: jest.fn(async (tenantId: string, key: string) =>
      [...store.values()].filter((u) => u.tenantId === tenantId && u.role === key).length,
    ),
    countAllByRoleKey: jest.fn(async (tenantId: string, key: string) =>
      [...store.values()].filter((u) => u.tenantId === tenantId && u.role === key).length,
    ),
    reassignRole: jest.fn(),
  };
}

/** In-memory `IUserRepository`. */
function userRepoStub(): jest.Mocked<IUserRepository> {
  const store = new Map<string, UserEntity>();
  return {
    store,
    findById: jest.fn(async (id: string) => store.get(id) ?? null),
    findByEmail: jest.fn(async (email: string) =>
      [...store.values()].find((u) => u.email === email) ?? null,
    ),
    existsByEmail: jest.fn(async (email: string) =>
      [...store.values()].some((u) => u.email === email),
    ),
    findByTenant: jest.fn(async (tenantId: string, query: QueryUserDto) => {
      const data = [...store.values()].filter(
        (u) => u.tenantId === tenantId && (!query.role || u.role === query.role),
      );
      return { data, total: data.length, page: 1, limit: 10, totalPages: 1 };
    }),
    save: jest.fn(async (u: UserEntity) => {
      store.set(u.id.toString(), u);
    }),
    update: jest.fn(async (u: UserEntity) => {
      store.set(u.id.toString(), u);
    }),
    delete: jest.fn(async (id: string) => {
      store.delete(id);
    }),
    touchLastActive: jest.fn(),
  } as unknown as jest.Mocked<IUserRepository>;
}

/** Wraps `Result.fail` into a real rejection, the way `roleErrorBody` lets a
 *  controller translate a use-case's message into a client-facing code. */
function toRejection(message: string): Error & { code?: string } {
  const body = roleErrorBody(message);
  const err = new Error(body.message) as Error & { code?: string };
  if (body.code) err.code = body.code;
  return err;
}

describe('assigning a custom role to a user', () => {
  let users: jest.Mocked<IUserRepository>;
  let roles: jest.Mocked<IRoleRepository>;
  let password: jest.Mocked<PasswordService>;
  let resolver: jest.Mocked<PermissionResolver>;
  let createUserUseCase: CreateUserUseCase;
  let updateUserUseCase: UpdateUserUseCase;
  let getUsersUseCase: GetUsersUseCase;

  beforeEach(async () => {
    users = userRepoStub();
    roles = roleRepoStub();
    password = {
      hash: jest.fn().mockResolvedValue('hashed'),
      compare: jest.fn(),
    } as unknown as jest.Mocked<PasswordService>;
    resolver = {
      invalidateUser: jest.fn(),
      invalidateTenant: jest.fn(),
      // An actor holding every permission; reach has its own spec.
      permissionsFor: jest.fn(async () => new Set(Object.values(Permission))),
    } as unknown as jest.Mocked<PermissionResolver>;

    createUserUseCase = new CreateUserUseCase(users, password, roles, resolver);
    // `users.store` is the same Map `IUserRepository` reads/writes, so the
    // port's counts stay accurate as tests reassign roles.
    updateUserUseCase = new UpdateUserUseCase(
      users,
      roles,
      resolver,
      permissionUsersStub((users as unknown as { store: Map<string, UserEntity> }).store),
      { execute: jest.fn(async () => undefined) } as any,
    );
    getUsersUseCase = new GetUsersUseCase(users);

    // Seed the five system role keys, as `EnsureDefaultRolesUseCase` would on
    // tenant creation, and a starting user to reassign in each test. `admin`
    // gets `SETTINGS_MANAGE` here — real tenants always seed it via
    // `DEFAULT_ROLES` (which grants it every permission); a tenant whose
    // admin role holds nothing is not a reachable state, so this fixture
    // giving it none was unrealistic. `[SETTINGS_MANAGE]` alone (rather than
    // the full `DEFAULT_ROLES` admin set) keeps this file's roles minimal —
    // only the one permission the last-admin invariant cares about matters
    // for these tests.
    for (const key of ['admin', 'product', 'tester', 'developer', 'guest']) {
      const permissions = key === 'admin' ? [Permission.SETTINGS_MANAGE] : [];
      await roles.save(role('t1', key, permissions));
    }
    const created = UserEntity.create(
      { tenantId: 't1', email: 'u1@acme.co', name: 'U1', passwordHash: 'x', role: 'tester' },
      new UniqueEntityID('u1'),
    );
    await users.save(created.getValue());

    // A holder for `admin` so the last-admin invariant has a surviving admin
    // to find — without one, every reassignment below would (correctly) trip
    // it, since `u1` itself never holds `admin` for most of these tests.
    const adminHolder = UserEntity.create(
      { tenantId: 't1', email: 'admin@acme.co', name: 'Admin', passwordHash: 'x', role: 'admin' },
      new UniqueEntityID('admin-holder'),
    );
    await users.save(adminHolder.getValue());
  });

  async function createUser(tenantId: string, dto: Partial<CreateUserDto>) {
    const result = await createUserUseCase.execute({
      tenantId,
      dto: dto as CreateUserDto,
      actorUserId: 'admin-holder',
    });
    if (result.isFailure) throw toRejection(result.error as string);
    return result.getValue();
  }

  async function updateUser(tenantId: string, id: string, dto: Partial<UpdateUserDto>) {
    const result = await updateUserUseCase.execute({ tenantId, id, dto: dto as UpdateUserDto });
    if (result.isFailure) throw toRejection(result.error as string);
    return result.getValue();
  }

  async function listUsers(tenantId: string, query: Partial<QueryUserDto>) {
    const result = await getUsersUseCase.execute({ tenantId, query: query as QueryUserDto });
    return result.getValue().data;
  }

  async function userRole(_tenantId: string, id: string): Promise<string> {
    const found = await users.findById(id);
    return found!.role;
  }

  it('accepts a role key that exists in the tenant', async () => {
    await roles.save(role('t1', 'qa-lead'));
    await expect(updateUser('t1', 'u1', { role: 'qa-lead' })).resolves.toBeDefined();
    expect(await userRole('t1', 'u1')).toBe('qa-lead');
  });

  it('rejects a role key that does not exist in the tenant', async () => {
    await expect(updateUser('t1', 'u1', { role: 'nope' })).rejects.toMatchObject({
      code: 'ROLE_NOT_FOUND',
    });
  });

  it('rejects a role key belonging to a different tenant', async () => {
    await roles.save(role('t2', 'qa-lead'));
    await expect(updateUser('t1', 'u1', { role: 'qa-lead' })).rejects.toMatchObject({
      code: 'ROLE_NOT_FOUND',
    });
  });

  it('still accepts the five seeded keys', async () => {
    for (const key of ['admin', 'product', 'tester', 'developer', 'guest']) {
      await expect(updateUser('t1', 'u1', { role: key })).resolves.toBeDefined();
    }
  });

  it('accepts a custom role at creation too', async () => {
    await roles.save(role('t1', 'qa-lead'));
    await expect(
      createUser('t1', { email: 'a@b.co', name: 'A', password: 'secret123', role: 'qa-lead' }),
    ).resolves.toBeDefined();
  });

  it('filters the user list by a custom role key', async () => {
    await roles.save(role('t1', 'qa-lead'));
    await updateUser('t1', 'u1', { role: 'qa-lead' });
    expect(await listUsers('t1', { role: 'qa-lead' })).toHaveLength(1);
  });

  it("invalidates that user's cached permissions on reassignment", async () => {
    await roles.save(role('t1', 'qa-lead'));
    await updateUser('t1', 'u1', { role: 'qa-lead' });
    expect(resolver.invalidateUser).toHaveBeenCalledWith('t1', 'u1');
  });
});
