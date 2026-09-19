import { CreateUserUseCase } from './create-user.use-case';
import { UpdateUserUseCase } from './update-user.use-case';
import { GetUsersUseCase } from './get-users.use-case';
import { IUserRepository } from '../repositories/user.repository';
import { UserEntity } from '../domain/entities/user.entity';
import { CreateUserDto } from '../dtos/create-user.dto';
import { UpdateUserDto } from '../dtos/update-user.dto';
import { QueryUserDto } from '../dtos/query-user.dto';
import { PasswordService } from '@module-shared/services/password.service';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { UniqueEntityID } from '@core/domain';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { IRoleRepository } from '@application/roles/repositories/role.repository';
import { roleErrorBody } from '@application/roles/domain/role-error-codes';

/** A tenant-scoped role, same shape `EnsureDefaultRolesUseCase` would create. */
function role(tenantId: string, key: string): RoleEntity {
  return RoleEntity.create({
    tenantId,
    key,
    name: key,
    description: '',
    permissions: [],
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
    } as unknown as jest.Mocked<PermissionResolver>;

    createUserUseCase = new CreateUserUseCase(users, password, roles);
    updateUserUseCase = new UpdateUserUseCase(users, roles, resolver);
    getUsersUseCase = new GetUsersUseCase(users);

    // Seed the five system role keys, as `EnsureDefaultRolesUseCase` would on
    // tenant creation, and a starting user to reassign in each test.
    for (const key of ['admin', 'product', 'tester', 'developer', 'guest']) {
      await roles.save(role('t1', key));
    }
    const created = UserEntity.create(
      { tenantId: 't1', email: 'u1@acme.co', name: 'U1', passwordHash: 'x', role: 'tester' },
      new UniqueEntityID('u1'),
    );
    await users.save(created.getValue());
  });

  async function createUser(tenantId: string, dto: Partial<CreateUserDto>) {
    const result = await createUserUseCase.execute({ tenantId, dto: dto as CreateUserDto });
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
