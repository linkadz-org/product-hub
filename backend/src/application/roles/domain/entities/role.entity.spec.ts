import { Permission } from '@core/interfaces';
import { RoleEntity } from './role.entity';

const base = {
  tenantId: 't1',
  key: 'qa-lead',
  name: 'QA Lead',
  description: '',
  permissions: [Permission.ISSUE_WRITE],
  isSystem: false,
  order: 10,
};

describe('RoleEntity', () => {
  it('reports the permissions it holds', () => {
    const r = RoleEntity.create(base);
    expect(r.has(Permission.ISSUE_WRITE)).toBe(true);
    expect(r.has(Permission.SETTINGS_MANAGE)).toBe(false);
  });

  it('rejects values outside the catalogue', () => {
    expect(() => RoleEntity.create({ ...base, permissions: ['issue.destroy'] }))
      .toThrow('UNKNOWN_PERMISSION');
  });

  it('de-duplicates permissions on set', () => {
    const r = RoleEntity.create(base);
    r.setPermissions([Permission.DOC_READ, Permission.DOC_READ]);
    expect(r.permissions).toEqual([Permission.DOC_READ]);
  });

  it('rejects a key that is not a slug', () => {
    expect(() => RoleEntity.create({ ...base, key: 'QA Lead' }))
      .toThrow('ROLE_KEY_INVALID');
  });

  it('rejects an empty name', () => {
    expect(() => RoleEntity.create({ ...base, name: '  ' }))
      .toThrow('ROLE_NAME_REQUIRED');
  });
});
