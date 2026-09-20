import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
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
 * **No mint-time scope cap.** There used to be one here (`capScopeToMinter`),
 * capping a new key's scope against its minter's permissions. It is gone, and
 * deliberately:
 *
 * - It could not close the escalation it was written for. `ApiKeyScope` has
 *   three tiers and the catalogue has 44 permissions; no projection of the
 *   one onto the other can say "may write issues but not docs". The real gate
 *   is now at each MCP write tool, which resolves the exact permission the
 *   equivalent HTTP route declares with `@Requires` (see
 *   `presentation/mcp/mcp-scope.ts`).
 * - It was wrong in the other direction too. A custom role holding
 *   `doc.write` but not `issue.write` was capped to `read-only` and lost MCP
 *   doc writes it legitimately had — a cap that strips a capability its owner
 *   genuinely holds.
 * - A mint-time snapshot cannot shrink. The per-tool check resolves the
 *   owner's permissions on every call, so revoking a role now shrinks a key
 *   that is already out there; the cap never could.
 *
 * So the requested scope is stored as asked, and it means only what it says:
 * a ceiling on *kind* of operation (read / write / delete), never a grant.
 */
@Injectable()
export class GenerateApiKeyUseCase
  implements
    IUsecaseExecute<
      { tenantId: string; userId: string; dto: CreateApiKeyDto },
      Result<GeneratedApiKey>
    >
{
  constructor(@Inject(IApiKeyRepository) private readonly keys: IApiKeyRepository) {}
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
    const created = ApiKeyEntity.create({
      tenantId,
      name: dto.name,
      keyHash: hash,
      prefix,
      createdBy: userId,
      scope: dto.scope ?? ApiKeyScope.READ_ONLY,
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
