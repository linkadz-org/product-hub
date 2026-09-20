import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { generateApiKey, hashApiKey } from '@module-shared/utils/api-key.util';
import { CreateApiKeyDto } from '../dtos/api-key.dtos';
import { ApiKeyEntity } from '../domain/api-key.entity';
import { ApiKeyScope } from '../domain/api-key.enums';
import { IApiKeyRepository } from '../repositories/api-key.repository';

export interface GeneratedApiKey {
  entity: ApiKeyEntity;
  /** Plaintext — return to the caller once, never stored. */
  plaintext: string;
}

/**
 * The ceiling a freshly minted key may carry, given what its minter may
 * actually do right now.
 *
 * `APIKEY_MANAGE` is seeded to admin, product **and** developer, and a key
 * authenticates on its hash alone — MCP never sees the minter's JWT again,
 * so the minted scope is the only gate on what it can do. Without this cap a
 * developer could mint themselves a `read-write-delete` key and delete bugs
 * the HTTP API denies them (`issue.delete.bug` is admin/product only). A key
 * can therefore never out-reach the person who created it: `read-write-delete`
 * needs `issue.delete`, `read-write` needs `issue.write`, and anything less
 * mints `read-only`.
 *
 * The cap is applied at mint time only. Existing keys are untouched, and no
 * read path re-evaluates it — revoking a permission does not shrink a key
 * that is already out there; that still needs a revoke.
 */
export function capScopeToMinter(
  requested: ApiKeyScope,
  minter: ReadonlySet<Permission>,
): ApiKeyScope {
  const ceiling = minter.has(Permission.ISSUE_DELETE)
    ? ApiKeyScope.READ_WRITE_DELETE
    : minter.has(Permission.ISSUE_WRITE)
      ? ApiKeyScope.READ_WRITE
      : ApiKeyScope.READ_ONLY;
  const rank: Record<ApiKeyScope, number> = {
    [ApiKeyScope.READ_ONLY]: 0,
    [ApiKeyScope.READ_WRITE]: 1,
    [ApiKeyScope.READ_WRITE_DELETE]: 2,
  };
  return rank[requested] <= rank[ceiling] ? requested : ceiling;
}

@Injectable()
export class GenerateApiKeyUseCase
  implements
    IUsecaseExecute<
      { tenantId: string; userId: string; dto: CreateApiKeyDto },
      Result<GeneratedApiKey>
    >
{
  constructor(
    @Inject(IApiKeyRepository) private readonly keys: IApiKeyRepository,
    // Required, never `@Optional()` — see `GetApiKeysUseCase`.
    private readonly permissions: PermissionResolver,
  ) {}
  async execute({
    tenantId,
    userId,
    dto,
  }: {
    tenantId: string;
    userId: string;
    dto: CreateApiKeyDto;
  }): Promise<Result<GeneratedApiKey>> {
    const { key, hash, prefix } = generateApiKey();
    const minter = await this.permissions.permissionsFor(tenantId, userId);
    const created = ApiKeyEntity.create({
      tenantId,
      name: dto.name,
      keyHash: hash,
      prefix,
      createdBy: userId,
      scope: capScopeToMinter(dto.scope ?? ApiKeyScope.READ_ONLY, minter),
    });
    if (created.isFailure) return Result.fail(created.error as string);
    const entity = created.getValue();
    await this.keys.save(entity);
    return Result.ok({ entity, plaintext: key });
  }
}

@Injectable()
export class GetApiKeysUseCase
  implements IUsecaseExecute<{ tenantId: string; userId: string }, Result<ApiKeyEntity[]>>
{
  constructor(
    @Inject(IApiKeyRepository) private readonly keys: IApiKeyRepository,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open — a module that forgot to wire it
    // would silently let everyone enumerate the tenant's credentials.
    private readonly permissions: PermissionResolver,
  ) {}
  async execute({
    tenantId,
    userId,
  }: {
    tenantId: string;
    userId: string;
  }): Promise<Result<ApiKeyEntity[]>> {
    const keys = await this.keys.findByTenant(tenantId);
    // `access.audit.all` sees the whole tenant; everyone else sees only what
    // they created — a key list is a list of credentials, so no role should
    // enumerate another's. Note this is deliberately *not* `APIKEY_MANAGE`:
    // product and developer hold that too, and mapping here would newly
    // expose every workspace credential to them.
    const auditAll = await this.permissions.can(tenantId, userId, Permission.ACCESS_AUDIT_ALL);
    return Result.ok(auditAll ? keys : keys.filter((k) => k.createdBy === userId));
  }
}

@Injectable()
export class RevokeApiKeyUseCase
  implements IUsecaseExecute<{ id: string; tenantId: string; userId: string }, Result<void>>
{
  constructor(
    @Inject(IApiKeyRepository) private readonly keys: IApiKeyRepository,
    // Required, never `@Optional()` — see `GetApiKeysUseCase`.
    private readonly permissions: PermissionResolver,
  ) {}
  async execute({
    id,
    tenantId,
    userId,
  }: {
    id: string;
    tenantId: string;
    userId: string;
  }): Promise<Result<void>> {
    const key = await this.keys.findById(id);
    if (!key || key.tenantId !== tenantId) return Result.fail('API key not found');
    // Same "not found" (not "forbidden") for someone else's key, so a caller
    // can't probe which ids exist outside their own.
    if (
      key.createdBy !== userId &&
      !(await this.permissions.can(tenantId, userId, Permission.ACCESS_AUDIT_ALL))
    ) {
      return Result.fail('API key not found');
    }
    await this.keys.delete(id);
    return Result.ok();
  }
}

@Injectable()
export class AuthenticateApiKeyUseCase
  implements IUsecaseExecute<{ key: string }, Result<ApiKeyEntity>>
{
  constructor(@Inject(IApiKeyRepository) private readonly keys: IApiKeyRepository) {}
  async execute({ key }: { key: string }): Promise<Result<ApiKeyEntity>> {
    if (!key) return Result.fail('Missing API key');
    const found = await this.keys.findByHash(hashApiKey(key));
    if (!found) return Result.fail('Invalid API key');
    found.markUsed();
    await this.keys.save(found);
    return Result.ok(found);
  }
}
