import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';
import { McpEventEntity } from '../domain/entities/mcp-event.entity';
import { McpEntity } from '../domain/enums/mcp.enums';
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

const noIssues = { findByRef: async () => null } as never;

describe('GetMcpEventsUseCase', () => {
  const query = { page: 1, limit: 10 } as never;
  const response = { data: [], total: 0, page: 1, limit: 10, totalPages: 1 };

  it('asks the repository for the whole tenant when the caller holds access.audit.all', async () => {
    const findByTenant = jest.fn().mockResolvedValue(response);
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, resolverFor('admin'), noIssues);

    await useCase.execute({ tenantId: 't1', userId: 'admin-1', query });

    expect(findByTenant).toHaveBeenCalledWith('t1', query, undefined);
  });

  it('narrows the repository query to the caller without access.audit.all', async () => {
    const findByTenant = jest.fn().mockResolvedValue(response);
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, resolverFor('developer'), noIssues);

    await useCase.execute({ tenantId: 't1', userId: 'dev-1', query });

    expect(findByTenant).toHaveBeenCalledWith('t1', query, 'dev-1');
  });

  it('narrows product too — mcp.read is not access.audit.all', async () => {
    const findByTenant = jest.fn().mockResolvedValue(response);
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, resolverFor('product'), noIssues);

    await useCase.execute({ tenantId: 't1', userId: 'pm-1', query });

    expect(findByTenant).toHaveBeenCalledWith('t1', query, 'pm-1');
  });

  // QA 18/10 (R6): history outlives access. A row about a bug the reader can't
  // see stays in the list but no longer names it.
  it('blanks a row about an issue of a kind the reader cannot read', async () => {
    const event = (entity: McpEntity, ref: string, title: string, label = '') =>
      McpEventEntity.create({
        tenantId: 't1', keyId: 'k', keyName: 'Key', userId: 'tom', userName: 'Tom', clientName: 'c',
        tool: 'add_comment', entity, entityId: ref, entityRef: ref, entityTitle: title, contextLabel: label,
        link: `/issues/${ref}`,
      }).getValue();
    const rows = [
      event(McpEntity.COMMENT, 'QC-1', 'Parent bug: login crash'),
      event(McpEntity.COMMENT, 'ENG-2', 'Parent task: onboarding'),
      event(McpEntity.LINK, 'ENG-2', 'Parent task: onboarding', 'ENG-2 relates to QC-1'),
    ];
    const findByTenant = jest.fn().mockResolvedValue({ ...response, data: rows, total: 3 });
    const issues = { findByRef: async (_t: string, ref: string) => ({ kind: ref.startsWith('QC') ? 'bug' : 'task' }) };
    const tasksOnly = {
      can: async () => false,
      permissionsFor: async () => new Set(['issue.read.task', 'mcp.read']),
    };
    const useCase = new GetMcpEventsUseCase({ findByTenant } as never, tasksOnly as never, issues as never);

    const { data, total } = (await useCase.execute({ tenantId: 't1', userId: 'tom', query })).getValue();

    expect(total).toBe(3);
    expect(data.map((e) => e.entityTitle)).toEqual(['', 'Parent task: onboarding', '']);
    expect(data[2].contextLabel).toBe('');
  });
});
