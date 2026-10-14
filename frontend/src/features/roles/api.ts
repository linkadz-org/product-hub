import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiGet, apiPatch, apiPost } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { t, type I18nKey } from '@/i18n';

/**
 * The tenant's roles. Flat, exactly as `RoleResponseDto` sends them — the
 * nested-DTO ban applies on the way in as well as out.
 *
 * `key` is the stable slug a user document points at. It is assigned once at
 * creation and **never changes**: renaming a role changes `name`, not `key`,
 * so nobody's role silently detaches.
 */
export interface RoleDto {
  id: string;
  key: string;
  name: string;
  description: string;
  /** The full stored set. `PATCH` replaces it wholesale — there is no delta. */
  permissions: string[];
  isSystem: boolean;
  order: number;
  /** How many users hold this role right now. Drives the delete dialog. */
  userCount: number;
  /** False only for a system role. */
  isDeletable: boolean;
}

export interface CreateRoleInput {
  key: string;
  name: string;
  description?: string;
  permissions?: string[];
}

export interface UpdateRoleInput {
  name?: string;
  description?: string;
  /** Full replacement list, never a delta. */
  permissions?: string[];
}

/** All four routes are `@Requires(settings.manage)`; pass `enabled: false`
 *  for anyone without it so the list isn't fetched into a 403. */
export function useRoles(enabled = true) {
  return useQuery({
    queryKey: ['roles'],
    queryFn: () => apiGet<RoleDto[]>('/roles'),
    enabled,
  });
}

export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRoleInput) => apiPost<RoleDto>('/roles', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['roles'] }),
  });
}

export function useUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, input }: { key: string; input: UpdateRoleInput }) =>
      apiPatch<RoleDto>(`/roles/${key}`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      // A role edit changes what its holders can do, and `GET /auth/me`
      // resolves permissions from the database on every load — so the people
      // list (which shows roles) and the signed-in session both go stale.
      qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
}

export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    // `apiDelete` sends no body, and `DELETE /v1/roles/:key` carries
    // `DeleteRoleDto { replacementRoleKey? }` — the role every holder moves
    // to. Dropped on the floor, the server would reject the delete with
    // ROLE_IN_USE even though the admin picked a replacement. Hence the raw
    // axios call rather than widening the shared helper for one caller.
    mutationFn: async ({
      key,
      replacementRoleKey,
    }: {
      key: string;
      replacementRoleKey?: string;
    }) => {
      const res = await api.delete(`/roles/${key}`, {
        data: replacementRoleKey ? { replacementRoleKey } : {},
      });
      return res.data.data as { ok: true };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      // Holders were moved to the replacement role server-side.
      qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
}

/**
 * The rejections this screen has to *word* itself. The server sends a real
 * English sentence too, but the workspace's language may not be English, so
 * a code we recognise wins and the message is the fallback for everything
 * else (validation failures, network trouble).
 */
const ROLE_ERROR_KEYS: Record<string, I18nKey> = {
  ROLE_LAST_ADMIN: 'roles.error.ROLE_LAST_ADMIN',
  ROLE_SYSTEM_LOCKED: 'roles.error.ROLE_SYSTEM_LOCKED',
  ROLE_IN_USE: 'roles.error.ROLE_IN_USE',
  ROLE_SELF_REPLACEMENT: 'roles.error.ROLE_SELF_REPLACEMENT',
  ROLE_KEY_TAKEN: 'roles.error.ROLE_KEY_TAKEN',
  // Reachable since the Duplicate dialog lets a human retype the generated
  // key; the rule itself still lives on `RoleEntity`, never here.
  ROLE_KEY_INVALID: 'roles.error.ROLE_KEY_INVALID',
  // Nobody may grant a permission they do not hold themselves — the rule that
  // stops "Workspace settings" being a back door to every other permission.
  ROLE_ESCALATION: 'roles.error.ROLE_ESCALATION',
  // ...and nobody may change a role that holds what they lack — the half that
  // stops a lesser role hollowing out `admin`.
  ROLE_OUT_OF_REACH: 'roles.error.ROLE_OUT_OF_REACH',
};

export function roleErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const key = error.code ? ROLE_ERROR_KEYS[error.code] : undefined;
    return key ? t(key) : error.message;
  }
  return t('roles.saveFailed');
}

/**
 * A slug for a duplicated role: lowercase, `-` separated, 32 chars max (the
 * backend's `key` limit), made unique against the keys already in use.
 * `RoleEntity` owns the real rule and rejects anything else with
 * `ROLE_KEY_INVALID`; this only has to produce something it accepts.
 */
export function suggestRoleKey(name: string, taken: readonly string[]): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28)
    // The slice can land mid-separator and leave the hyphen dangling.
    .replace(/-+$/, '');
  // `RoleEntity`'s rule is `/^[a-z][a-z0-9-]{1,31}$/`: a key starts with a
  // letter and is at least two characters. A name of digits ("2026") or with
  // no ASCII letters at all (a Korean name) cannot be one, so it falls back
  // rather than suggesting a key the server will reject.
  const base = /^[a-z][a-z0-9-]+$/.test(slug) ? slug : 'role';
  if (!taken.includes(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`.slice(0, 32);
}
