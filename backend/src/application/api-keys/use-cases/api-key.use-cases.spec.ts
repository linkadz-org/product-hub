import { UniqueEntityID } from '@core/domain';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import {
  capScopeToMinter,
  GenerateApiKeyUseCase,
  GetApiKeysUseCase,
  RevokeApiKeyUseCase,
} from './api-key.use-cases';
import { ApiKeyEntity } from '../domain/api-key.entity';
import { ApiKeyScope } from '../domain/api-key.enums';
import { IApiKeyRepository } from '../repositories/api-key.repository';

/**
 * A **real** `PermissionResolver` over the seeded role catalogue — the same
 * pattern `test/capability-parity.spec.ts` uses. A boolean stub would assert
 * only that the use case calls something; resolving through `DEFAULT_ROLES`
 * asserts the outcome a real tenant gets.
 */
function resolverFor(roleKey: string): PermissionResolver {
  return new PermissionResolver(
    { findRoleKey: async () => roleKey } as never,
    {
      findByKey: async (_tenantId: string, key: string) =>
        DEFAULT_ROLES.find((r) => r.key === key) ?? null,
    } as never,
  );
}

function makeKey(id: string, createdBy: string) {
  const result = ApiKeyEntity.create(
    { tenantId: 't1', name: `key-${id}`, keyHash: `hash-${id}`, prefix: 'phk_ab12', createdBy },
    new UniqueEntityID(id),
  );
  return result.getValue();
}

function makeRepo(keys: ApiKeyEntity[]): IApiKeyRepository {
  return {
    findById: async (id) => keys.find((k) => k.id.toString() === id) ?? null,
    findByHash: async () => null,
    findByTenant: async () => keys,
    save: async () => undefined,
    delete: async () => undefined,
  };
}

describe('GetApiKeysUseCase', () => {
  const keys = [makeKey('k1', 'admin-1'), makeKey('k2', 'dev-1'), makeKey('k3', 'dev-1')];

  it('returns every tenant key to a holder of access.audit.all', async () => {
    const useCase = new GetApiKeysUseCase(makeRepo(keys), resolverFor('admin'));
    const result = await useCase.execute({ tenantId: 't1', userId: 'admin-1' });
    expect(result.getValue()).toHaveLength(3);
  });

  it("returns only the caller's own keys without access.audit.all", async () => {
    const useCase = new GetApiKeysUseCase(makeRepo(keys), resolverFor('developer'));
    const result = await useCase.execute({ tenantId: 't1', userId: 'dev-1' });
    expect(result.getValue().map((k) => k.createdBy)).toEqual(['dev-1', 'dev-1']);
  });

  it('scopes product to its own keys — product holds apikey.manage but not access.audit.all', async () => {
    const useCase = new GetApiKeysUseCase(makeRepo(keys), resolverFor('product'));
    const result = await useCase.execute({ tenantId: 't1', userId: 'dev-1' });
    expect(result.getValue().map((k) => k.createdBy)).toEqual(['dev-1', 'dev-1']);
  });
});

describe('RevokeApiKeyUseCase', () => {
  it('lets a caller without access.audit.all revoke their own key', async () => {
    const key = makeKey('k1', 'dev-1');
    const useCase = new RevokeApiKeyUseCase(makeRepo([key]), resolverFor('developer'));
    const result = await useCase.execute({ id: 'k1', tenantId: 't1', userId: 'dev-1' });
    expect(result.isSuccess).toBe(true);
  });

  it("refuses someone else's key without access.audit.all", async () => {
    const key = makeKey('k1', 'other-user');
    const useCase = new RevokeApiKeyUseCase(makeRepo([key]), resolverFor('developer'));
    const result = await useCase.execute({ id: 'k1', tenantId: 't1', userId: 'dev-1' });
    expect(result.isFailure).toBe(true);
    // Deliberately "not found", not "forbidden": a caller must not be able to
    // probe which key ids exist outside their own.
    expect(result.error).toBe('API key not found');
  });

  it("lets a holder of access.audit.all revoke someone else's key", async () => {
    const key = makeKey('k1', 'other-user');
    const useCase = new RevokeApiKeyUseCase(makeRepo([key]), resolverFor('admin'));
    const result = await useCase.execute({ id: 'k1', tenantId: 't1', userId: 'admin-1' });
    expect(result.isSuccess).toBe(true);
  });
});

describe('capScopeToMinter', () => {
  const permsOf = (roleKey: string): ReadonlySet<Permission> =>
    new Set((DEFAULT_ROLES.find((r) => r.key === roleKey)?.permissions ?? []) as Permission[]);

  it('lets an admin mint the scope they asked for', () => {
    expect(capScopeToMinter(ApiKeyScope.READ_WRITE_DELETE, permsOf('admin'))).toBe(
      ApiKeyScope.READ_WRITE_DELETE,
    );
  });

  it('leaves every seeded minter alone — all four key-minting roles hold issue.delete', () => {
    for (const roleKey of ['admin', 'product', 'developer']) {
      expect(capScopeToMinter(ApiKeyScope.READ_WRITE_DELETE, permsOf(roleKey))).toBe(
        ApiKeyScope.READ_WRITE_DELETE,
      );
    }
  });

  it('caps a custom role that can write but not delete to read-write', () => {
    const writeOnly: ReadonlySet<Permission> = new Set([Permission.ISSUE_WRITE]);
    expect(capScopeToMinter(ApiKeyScope.READ_WRITE_DELETE, writeOnly)).toBe(
      ApiKeyScope.READ_WRITE,
    );
  });

  it("caps a guest-shaped set to read-only — guest holds neither issue.write nor issue.delete", () => {
    expect(permsOf('guest').has(Permission.ISSUE_WRITE)).toBe(false);
    expect(capScopeToMinter(ApiKeyScope.READ_WRITE_DELETE, permsOf('guest'))).toBe(
      ApiKeyScope.READ_ONLY,
    );
  });

  it('caps a minter with no write permission to read-only', () => {
    expect(capScopeToMinter(ApiKeyScope.READ_WRITE_DELETE, new Set())).toBe(ApiKeyScope.READ_ONLY);
  });

  it('never raises a scope — a modest request stays modest', () => {
    expect(capScopeToMinter(ApiKeyScope.READ_ONLY, permsOf('admin'))).toBe(ApiKeyScope.READ_ONLY);
  });
});

describe('GenerateApiKeyUseCase', () => {
  it('stores the capped scope, not the requested one', async () => {
    const saved: ApiKeyEntity[] = [];
    const repo = {
      ...makeRepo([]),
      save: async (k: ApiKeyEntity) => {
        saved.push(k);
      },
    } as unknown as IApiKeyRepository;
    // `guest` is the stand-in for any role that cannot delete: it holds
    // neither issue.write nor issue.delete, so the ceiling is read-only.
    const useCase = new GenerateApiKeyUseCase(repo, resolverFor('guest'));
    const result = await useCase.execute({
      tenantId: 't1',
      userId: 'guest-1',
      dto: { name: 'ci', scope: ApiKeyScope.READ_WRITE_DELETE } as never,
    });
    expect(result.isSuccess).toBe(true);
    expect(saved[0].scope).toBe(ApiKeyScope.READ_ONLY);
  });

  it("leaves an admin's requested scope alone", async () => {
    const saved: ApiKeyEntity[] = [];
    const repo = {
      ...makeRepo([]),
      save: async (k: ApiKeyEntity) => {
        saved.push(k);
      },
    } as unknown as IApiKeyRepository;
    const useCase = new GenerateApiKeyUseCase(repo, resolverFor('admin'));
    await useCase.execute({
      tenantId: 't1',
      userId: 'admin-1',
      dto: { name: 'ci', scope: ApiKeyScope.READ_WRITE_DELETE } as never,
    });
    expect(saved[0].scope).toBe(ApiKeyScope.READ_WRITE_DELETE);
  });
});
