import { Permission } from '@core/interfaces';
import { RoleRepository } from './role.repository';
import { RoleDoc } from '../entities/role.schema';

describe('RoleRepository toDomain', () => {
  // Exercise the mapper directly, without a live Mongo connection —
  // toDomain is pure given a document, so no InjectModel/model instance is needed.
  const repo = Object.create(RoleRepository.prototype) as {
    toDomain(doc: RoleDoc): { permissions: string[] };
  };

  const baseDoc = (permissions: string[]): RoleDoc =>
    ({
      _id: 'role-1',
      tenantId: 'tenant-1',
      key: 'custom-role',
      name: 'Custom Role',
      description: '',
      permissions,
      isSystem: false,
      order: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as RoleDoc;

  it('drops an unknown permission string and keeps the valid ones', () => {
    const doc = baseDoc([Permission.ISSUE_WRITE, 'issue.destroy', Permission.DOC_READ]);
    const entity = repo.toDomain(doc);
    expect(entity.permissions).toEqual([Permission.ISSUE_WRITE, Permission.DOC_READ]);
  });

  it('does not throw when every stored permission is unknown', () => {
    const doc = baseDoc(['issue.destroy', 'made-up.permission']);
    expect(() => repo.toDomain(doc)).not.toThrow();
    expect(repo.toDomain(doc).permissions).toEqual([]);
  });
});
