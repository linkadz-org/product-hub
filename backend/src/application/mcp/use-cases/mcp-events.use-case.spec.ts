import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { GetMcpEventsUseCase } from './mcp.use-cases';

/**
 * Pure unit test for the event-history scoping: a holder of
 * `access.audit.all` reads the whole tenant's log, everyone else is narrowed
 * to their own userId — mirrors `GetApiKeysUseCase`'s scoping in
 * ../../api-keys. The resolver is a **real** one over the seeded role
 * catalogue, so these assert the outcome a real tenant gets.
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

describe('GetMcpEventsUseCase', () => {
  const query = { page: 1, limit: 10 } as never;
  const response = { data: [], total: 0, page: 1, limit: 10, totalPages: 1 };

  it('asks the repository for the whole tenant when the caller holds access.audit.all', async () => {
    const findByTenant = jest.fn().mockResolvedValue(response);
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, resolverFor('admin'));

    await useCase.execute({ tenantId: 't1', userId: 'admin-1', query });

    expect(findByTenant).toHaveBeenCalledWith('t1', query, undefined);
  });

  it('narrows the repository query to the caller without access.audit.all', async () => {
    const findByTenant = jest.fn().mockResolvedValue(response);
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, resolverFor('developer'));

    await useCase.execute({ tenantId: 't1', userId: 'dev-1', query });

    expect(findByTenant).toHaveBeenCalledWith('t1', query, 'dev-1');
  });

  it('narrows product too — mcp.read is not access.audit.all', async () => {
    const findByTenant = jest.fn().mockResolvedValue(response);
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, resolverFor('product'));

    await useCase.execute({ tenantId: 't1', userId: 'pm-1', query });

    expect(findByTenant).toHaveBeenCalledWith('t1', query, 'pm-1');
  });
});
