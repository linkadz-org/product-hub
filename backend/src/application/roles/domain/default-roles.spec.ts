import { ALL_PERMISSIONS, Permission } from '@core/interfaces';
import { COMMON_SIX, DEFAULT_ROLES, SYSTEM_ROLE_KEYS } from './default-roles';

const perms = (key: string) =>
  DEFAULT_ROLES.find((r) => r.key === key)!.permissions;

describe('DEFAULT_ROLES', () => {
  it('seeds exactly the five legacy role keys', () => {
    expect(DEFAULT_ROLES.map((r) => r.key).sort())
      .toEqual(['admin', 'developer', 'guest', 'product', 'tester']);
    expect([...SYSTEM_ROLE_KEYS].sort())
      .toEqual(['admin', 'developer', 'guest', 'product', 'tester']);
  });

  it('gives admin every permission in the catalogue', () => {
    expect(perms('admin').sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it('withholds from product exactly the admin-only powers, keeping ISSUE_DELETE_BUG', () => {
    const missing = ALL_PERMISSIONS.filter((p) => !perms('product').includes(p));
    expect(missing.sort()).toEqual([
      Permission.INTEGRATION_MANAGE,
      Permission.OKR_DELETE,
      Permission.ROADMAP_DELETE,
      Permission.SETTINGS_MANAGE,
      Permission.USER_MANAGE,
      Permission.ISSUE_PERSONAL_ANY,
      Permission.SAVEDVIEW_MANAGE,
      Permission.ACCESS_AUDIT_ALL,
    ].sort());
    expect(perms('product')).toContain(Permission.ISSUE_DELETE_BUG);
  });

  it('withholds team and cycle management from tester and developer', () => {
    for (const key of ['tester', 'developer']) {
      expect(perms(key)).not.toContain(Permission.TEAM_MANAGE);
      expect(perms(key)).not.toContain(Permission.CYCLE_MANAGE);
    }
  });

  it('gives developer api-key and MCP access but not doc authoring', () => {
    expect(perms('developer')).toContain(Permission.APIKEY_MANAGE);
    expect(perms('developer')).toContain(Permission.MCP_READ);
    expect(perms('developer')).not.toContain(Permission.DOC_WRITE);
  });

  it('withholds api-key access from tester', () => {
    expect(perms('tester')).not.toContain(Permission.APIKEY_MANAGE);
  });

  it('seeds guest with every read plus the six currently-ungated writes', () => {
    const guest = perms('guest');
    // USER_READ / USER_READ_DETAIL and MCP_READ also match '.read' but are
    // @Roles-gated today (asserted "not contain" below), so they're excluded here
    // too — otherwise this loop would contradict those assertions.
    for (const p of ALL_PERMISSIONS.filter(
      (x) => x.includes('.read')
        && x !== Permission.USER_READ
        && x !== Permission.USER_READ_DETAIL
        && x !== Permission.MCP_READ,
    )) {
      expect(guest).toContain(p);
    }
    for (const p of [
      Permission.UPLOAD_CREATE, Permission.SAVEDVIEW_WRITE,
      Permission.SAVEDVIEW_SHARE, Permission.ISSUELINK_WRITE,
      Permission.REACTION_WRITE, Permission.ACTIVITY_READ,
    ]) {
      expect(guest).toContain(p);
    }
    expect(guest).not.toContain(Permission.ISSUE_WRITE);
    expect(guest).not.toContain(Permission.USER_READ);       // @Roles-gated today
    expect(guest).not.toContain(Permission.USER_READ_DETAIL);
  });

  it('every seeded permission is in the catalogue', () => {
    for (const role of DEFAULT_ROLES) {
      for (const p of role.permissions) expect(ALL_PERMISSIONS).toContain(p);
    }
  });

  it('withholds MCP access from tester and guest', () => {
    expect(perms('tester')).not.toContain(Permission.MCP_READ);
    expect(perms('guest')).not.toContain(Permission.MCP_READ);
  });

  it('gives admin the four new capability permissions automatically', () => {
    for (const p of [
      Permission.ISSUE_PERSONAL_ANY, Permission.ISSUE_DELETE_BUG,
      Permission.SAVEDVIEW_MANAGE, Permission.ACCESS_AUDIT_ALL,
    ]) {
      expect(perms('admin')).toContain(p);
    }
  });

  it('does not leak the new capability permissions into guest', () => {
    const guest = DEFAULT_ROLES.find((r) => r.key === 'guest')!.permissions;
    for (const p of [
      Permission.ISSUE_PERSONAL_ANY, Permission.ISSUE_DELETE_BUG,
      Permission.SAVEDVIEW_MANAGE, Permission.ACCESS_AUDIT_ALL,
    ]) {
      expect(guest).not.toContain(p);
    }
  });

  it('OPEN_READS still contains only read permissions', () => {
    const guest = DEFAULT_ROLES.find((r) => r.key === 'guest')!.permissions;
    const nonRead = guest.filter((p) => !p.includes('.read') && !COMMON_SIX.includes(p));
    expect(nonRead).toEqual([]);
  });
});
