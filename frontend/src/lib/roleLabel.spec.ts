import { describe, expect, it } from 'vitest';
import { roleDisplayName, roleOptionsFor } from './roleLabel';

describe('roleDisplayName', () => {
  it('uses the translated label for a built-in role', () => {
    expect(roleDisplayName('admin', 'Admin')).toBe('Admin');
  });

  // QA 2026-10-14 (L3): the sidebar showed `task-only` for a custom role.
  it('uses the role’s own name for a custom role, never its key', () => {
    expect(roleDisplayName('task-only', 'Task Only')).toBe('Task Only');
  });

  // QA 2026-10-14 (M1): an account left on a deleted role looked normal.
  it('says the role is missing when the server reports it gone', () => {
    const label = roleDisplayName('contractor', null);
    expect(label).not.toBe('contractor');
    expect(label).toMatch(/no role/i);
  });
});

describe('roleOptionsFor', () => {
  const tenantRoles = [
    { key: 'admin', name: 'Admin' },
    { key: 'guest', name: 'Guest' },
  ];

  it('lists the tenant’s roles by name', () => {
    expect(roleOptionsFor('guest', tenantRoles)).toEqual([
      { value: 'admin', label: 'Admin' },
      { value: 'guest', label: 'Guest' },
    ]);
  });

  it('flags a held role key the tenant no longer has, instead of showing the bare key', () => {
    const [first] = roleOptionsFor('contractor', tenantRoles);
    expect(first.value).toBe('contractor');
    expect(first.label).not.toBe('contractor');
    expect(first.label).toMatch(/deleted/i);
  });
});
