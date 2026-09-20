import { UniqueEntityID } from '@core/domain';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import {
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

describe('GenerateApiKeyUseCase', () => {
  const repoCollecting = (saved: ApiKeyEntity[]): IApiKeyRepository =>
    ({
      ...makeRepo([]),
      save: async (k: ApiKeyEntity) => {
        saved.push(k);
      },
    }) as unknown as IApiKeyRepository;

  /**
   * The mint-time cap (`capScopeToMinter`) is gone on purpose — see the long
   * comment above the use case. A scope is a ceiling on the *kind* of
   * operation, never a grant: what a key may actually write is resolved from
   * its owner's permissions at each MCP write tool, on every call. Capping
   * here could not express "docs but not issues", and it actively stripped
   * MCP doc writes from a custom role that held `doc.write` without
   * `issue.write`.
   */
  it('stores the requested scope verbatim — the scope is a ceiling, not a grant', async () => {
    const saved: ApiKeyEntity[] = [];
    const useCase = new GenerateApiKeyUseCase(repoCollecting(saved));
    const result = await useCase.execute({
      tenantId: 't1',
      userId: 'dev-1',
      dto: { name: 'ci', scope: ApiKeyScope.READ_WRITE_DELETE } as never,
    });
    expect(result.isSuccess).toBe(true);
    expect(saved[0].scope).toBe(ApiKeyScope.READ_WRITE_DELETE);
  });

  it('defaults to read-only when no scope is asked for', async () => {
    const saved: ApiKeyEntity[] = [];
    const useCase = new GenerateApiKeyUseCase(repoCollecting(saved));
    await useCase.execute({ tenantId: 't1', userId: 'dev-1', dto: { name: 'ci' } as never });
    expect(saved[0].scope).toBe(ApiKeyScope.READ_ONLY);
  });
});
