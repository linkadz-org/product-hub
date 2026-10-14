import { Permission } from '@core/interfaces';
import { AuditActor, AuditEntity } from '@application/audit-log/domain/enums/audit.enums';
import { ACTIVITY_ENTITY_PERMISSION } from '@application/audit-log/use-cases/get-activity.use-case';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository } from '../repositories/role.repository';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { CreateRoleUseCase, DeleteRoleUseCase, UpdateRoleUseCase } from './role.use-cases';

/**
 * Who changed whose access, and when.
 *
 * The product has a full audit-log engine, and roles were not wired into it:
 * `AuditEntity` listed only testcase, report, issue, doc_page and
 * roadmap_item. So the one question an admin actually has to answer in a
 * dispute — "who gave them that permission?" — had no answer anywhere, while
 * every roadmap-item title change was recorded.
 *
 * Recording it creates a second obligation, which the last block here pins: a
 * role's history is itself sensitive, so reading it needs the permission that
 * gates changing it, not merely `activity.read`.
 */
function role(
  overrides: Partial<{ key: string; permissions: string[]; isSystem: boolean }> = {},
): RoleEntity {
  return RoleEntity.create({
    tenantId: 't1',
    key: overrides.key ?? 'ops',
    name: overrides.key ?? 'Ops',
    description: '',
    permissions: overrides.permissions ?? [],
    isSystem: overrides.isSystem ?? false,
    order: 0,
  });
}

const ACTOR = { actorUserId: 'u-admin', actorName: 'Ada' };

describe('role changes are recorded in the audit log', () => {
  let store: Map<string, RoleEntity>;
  let repo: IRoleRepository;
  let users: IPermissionUserPort;
  let resolver: { invalidateTenant: jest.Mock; invalidateUser: jest.Mock; permissionsFor: jest.Mock };
  let activity: { execute: jest.Mock };

  beforeEach(() => {
    store = new Map<string, RoleEntity>([
      ['admin', role({ key: 'admin', isSystem: true, permissions: [Permission.SETTINGS_MANAGE] })],
      ['ops', role({ key: 'ops', permissions: [Permission.ISSUE_WRITE] })],
      ['spare', role({ key: 'spare', permissions: [] })],
    ]);
    repo = {
      findByTenant: jest.fn(async () => [...store.values()]),
      findByKey: jest.fn(async (_t: string, k: string) => store.get(k) ?? null),
      save: jest.fn(async (r: RoleEntity) => {
        store.set(r.key, r);
        return r;
      }),
      delete: jest.fn(async (_t: string, k: string) => {
        store.delete(k);
      }),
    };
    users = {
      findRoleKey: jest.fn(async () => 'admin'),
      countByRoleKey: jest.fn(async () => 1),
      countAllByRoleKey: jest.fn(async () => 1),
      reassignRole: jest.fn(async () => undefined),
    };
    resolver = {
      invalidateTenant: jest.fn(),
      invalidateUser: jest.fn(),
      permissionsFor: jest.fn(async () => new Set<string>(Object.values(Permission))),
    };
    activity = { execute: jest.fn(async () => undefined) };
  });

  const create = () => new CreateRoleUseCase(repo, resolver as any, activity as any);
  const update = () => new UpdateRoleUseCase(repo, users, resolver as any, activity as any);
  const remove = () => new DeleteRoleUseCase(repo, users, resolver as any, activity as any);

  it('records the creation of a role, with the permissions it starts with', async () => {
    await create().execute({
      tenantId: 't1',
      ...ACTOR,
      dto: { key: 'qa', name: 'QA', permissions: [Permission.REPORT_WRITE] },
    });

    expect(activity.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        entity: AuditEntity.ROLE,
        entityRef: 'qa',
        actor: { type: AuditActor.USER, id: 'u-admin', name: 'Ada' },
        changes: expect.arrayContaining([
          expect.objectContaining({ field: 'created', newValue: 'QA' }),
          expect.objectContaining({ field: 'permissions', newValue: 'report.write' }),
        ]),
      }),
    );
  });

  it('records a permission change as old → new, so the diff is readable', async () => {
    await update().execute({
      tenantId: 't1',
      ...ACTOR,
      key: 'ops',
      dto: { permissions: [Permission.ISSUE_WRITE, Permission.ISSUE_DELETE] },
    });

    const row = activity.execute.mock.calls[0]?.[0];
    expect(row.entity).toBe(AuditEntity.ROLE);
    expect(row.entityRef).toBe('ops');
    const change = row.changes.find((c: { field: string }) => c.field === 'permissions');
    expect(change.oldValue).toBe('issue.write');
    expect(change.newValue).toBe('issue.write, issue.delete');
  });

  it('records a rename', async () => {
    await update().execute({ tenantId: 't1', ...ACTOR, key: 'ops', dto: { name: 'Operations' } });
    const row = activity.execute.mock.calls[0]?.[0];
    expect(row.changes).toEqual([
      expect.objectContaining({ field: 'name', oldValue: 'ops', newValue: 'Operations' }),
    ]);
  });

  it('records nothing when an update changes nothing', async () => {
    await update().execute({
      tenantId: 't1',
      ...ACTOR,
      key: 'ops',
      dto: { permissions: [Permission.ISSUE_WRITE] },
    });
    const row = activity.execute.mock.calls[0]?.[0];
    expect(row?.changes ?? []).toEqual([]);
  });

  it('records a deletion, naming where its members went', async () => {
    await remove().execute({
      tenantId: 't1',
      ...ACTOR,
      key: 'ops',
      dto: { replacementRoleKey: 'spare' },
    });

    expect(activity.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: AuditEntity.ROLE,
        entityRef: 'ops',
        changes: [expect.objectContaining({ field: 'deleted', newValue: 'spare' })],
      }),
    );
  });

  /**
   * Losing a history row must never fail the edit — the engine already
   * swallows its own errors for that reason, and the callers here must not
   * reintroduce the failure by awaiting it unguarded.
   */
  it('still completes the edit when the audit write throws', async () => {
    activity.execute.mockRejectedValue(new Error('mongo down'));
    await expect(
      update().execute({ tenantId: 't1', ...ACTOR, key: 'ops', dto: { name: 'Operations' } }),
    ).resolves.toBeDefined();
  });
});

describe('a role or user history is read behind the permission that changes it', () => {
  it('gates role history on settings.manage', () => {
    expect(ACTIVITY_ENTITY_PERMISSION[AuditEntity.ROLE]).toBe(Permission.SETTINGS_MANAGE);
  });

  it('gates user history on user.manage', () => {
    expect(ACTIVITY_ENTITY_PERMISSION[AuditEntity.USER]).toBe(Permission.USER_MANAGE);
  });

  /**
   * `activity.read` alone must not be enough. Guest holds it — the point of
   * recording who changed whose access is lost if everyone can read it.
   */
  it('does not settle for activity.read', () => {
    for (const entity of [AuditEntity.ROLE, AuditEntity.USER]) {
      expect(ACTIVITY_ENTITY_PERMISSION[entity]).not.toBe(Permission.ACTIVITY_READ);
    }
  });
});
