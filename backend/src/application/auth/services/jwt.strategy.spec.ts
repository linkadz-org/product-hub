import { UnauthorizedException } from '@nestjs/common';
import { Role, JwtPayload } from '@core/interfaces';
import { ITenantRepository } from '@application/tenants/repositories/tenant.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { JwtStrategy } from './jwt.strategy';

function makeTenants(overrides: Partial<ITenantRepository> = {}): ITenantRepository {
  return {
    findById: jest.fn().mockResolvedValue({ isSuspended: false }),
    findManyByIds: jest.fn(),
    findAll: jest.fn(),
    existsBySlug: jest.fn(),
    countAll: jest.fn(),
    allIds: jest.fn(),
    save: jest.fn(),
    ...overrides,
  } as unknown as ITenantRepository;
}

function makeUsers(overrides: Partial<IPermissionUserPort> = {}): IPermissionUserPort {
  return {
    findRoleKey: jest.fn().mockResolvedValue(Role.ADMIN),
    countByRoleKey: jest.fn(),
    countAllByRoleKey: jest.fn(),
    reassignRole: jest.fn(),
    ...overrides,
  };
}

function payload(overrides: Partial<JwtPayload> = {}): JwtPayload {
  return {
    userId: 'u1',
    tenantId: 't1',
    email: 'a@b.com',
    name: 'A',
    role: Role.ADMIN,
    ...overrides,
  };
}

describe('JwtStrategy', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it("returns the user's current stored role, not the token's role", async () => {
    const users = makeUsers({ findRoleKey: jest.fn().mockResolvedValue(Role.DEVELOPER) });
    const strategy = new JwtStrategy(makeTenants(), users);

    const result = await strategy.validate(payload({ role: Role.ADMIN }));

    expect(result.role).toBe(Role.DEVELOPER);
    expect(users.findRoleKey).toHaveBeenCalledWith('t1', 'u1');
  });

  it('memoizes the role read for the TTL — a second request within it makes no DB read', async () => {
    const findRoleKey = jest.fn().mockResolvedValue(Role.DEVELOPER);
    const users = makeUsers({ findRoleKey });
    const strategy = new JwtStrategy(makeTenants(), users);

    await strategy.validate(payload());
    await strategy.validate(payload());

    expect(findRoleKey).toHaveBeenCalledTimes(1);
  });

  it('re-reads the role once the memo expires', async () => {
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(0);
    const findRoleKey = jest.fn().mockResolvedValue(Role.DEVELOPER);
    const users = makeUsers({ findRoleKey });
    const strategy = new JwtStrategy(makeTenants(), users);

    await strategy.validate(payload());
    nowSpy.mockReturnValue(30_001);
    await strategy.validate(payload());

    expect(findRoleKey).toHaveBeenCalledTimes(2);
    nowSpy.mockRestore();
  });

  it('fails closed with UnauthorizedException when the user no longer exists', async () => {
    const users = makeUsers({ findRoleKey: jest.fn().mockResolvedValue(null) });
    const strategy = new JwtStrategy(makeTenants(), users);

    await expect(strategy.validate(payload())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('still rejects a suspended tenant before ever reading the role', async () => {
    const tenants = makeTenants({
      findById: jest.fn().mockResolvedValue({ isSuspended: true }),
    });
    const findRoleKey = jest.fn().mockResolvedValue(Role.ADMIN);
    const users = makeUsers({ findRoleKey });
    const strategy = new JwtStrategy(tenants, users);

    await expect(strategy.validate(payload())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findRoleKey).not.toHaveBeenCalled();
  });

  it('treats a missing tenant as not-suspended, same as before', async () => {
    const tenants = makeTenants({ findById: jest.fn().mockResolvedValue(null) });
    const users = makeUsers();
    const strategy = new JwtStrategy(tenants, users);

    await expect(strategy.validate(payload())).resolves.toMatchObject({ role: Role.ADMIN });
  });
});
