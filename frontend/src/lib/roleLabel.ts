import { t } from '@/i18n';
import { ROLE_LABEL } from '@/types/enums';

/**
 * What to call the role a person holds. Built-in roles use their translated
 * label; a custom role uses its own name — never the key, which is an id.
 *
 * `roleName` is `null` exactly when `/auth/me` found no such role in the
 * tenant: the account then resolves no permissions, and saying so beats an
 * ordinary-looking app where nothing works.
 */
export function roleDisplayName(roleKey: string, roleName: string | null | undefined): string {
  if (roleName === null) return t('roles.noRole');
  return ROLE_LABEL[roleKey] ?? roleName ?? roleKey;
}

/**
 * One person's role picker. The role they hold today is always an option — a
 * key the tenant no longer has is labelled "Deleted role" rather than shown bare,
 * so an admin can see who needs moving.
 */
export function roleOptionsFor(
  current: string,
  tenantRoles: readonly { key: string; name: string }[],
): { value: string; label: string }[] {
  const base = tenantRoles.map((r) => ({ value: r.key, label: r.name }));
  return base.some((o) => o.value === current)
    ? base
    // Short, because it sits in a narrow picker; the key itself is an id
    // nobody needs to read — the point is that this person needs a new role.
    : [{ value: current, label: t('roles.deletedRole') }, ...base];
}
