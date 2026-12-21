import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { t, type I18nKey } from '@/i18n';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import type { ListResponse, UserDto } from '@/types/dto';
import type { Role } from '@/types/enums';

/**
 * Canonical query-hook pattern. Admin-only endpoints — pass `enabled: false`
 * for non-admins so the list isn't fetched.
 */
export function useUsers(
  params?: { page?: number; limit?: number; search?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: ['users', params],
    queryFn: () => apiGet<ListResponse<UserDto>>('/users', params),
    enabled,
  });
}

/**
 * Why the server refused a change to a person, in words for the admin. The
 * reach rule answers with a list of raw permission keys; these say what it
 * means for *this* action instead.
 */
const PERSON_ERROR_KEYS: Record<string, I18nKey> = {
  // Their role holds something you don't: you can't reset, suspend,
  // reactivate, delete — or move — them.
  ROLE_OUT_OF_REACH: 'people.error.outOfReach',
  // The role you picked holds something you don't, so you can't hand it out.
  ROLE_ESCALATION: 'people.error.escalation',
  ROLE_SELF_CHANGE: 'people.error.selfRole',
  ROLE_LAST_ADMIN: 'roles.error.ROLE_LAST_ADMIN',
};

export function personErrorMessage(error: unknown, fallback: I18nKey): string {
  if (error instanceof ApiError) {
    const key = error.code ? PERSON_ERROR_KEYS[error.code] : undefined;
    return key ? t(key) : error.message;
  }
  return t(fallback);
}

export interface CreateUserInput {
  name: string;
  email: string;
  password: string;
  role?: Role;
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateUserInput) => apiPost<UserDto>('/users', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; role?: Role } }) =>
      apiPatch<UserDto>(`/users/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
    // The role select snaps back on a refusal; say why rather than leave it
    // looking like the pick didn't take.
    onError: (error: unknown) => toast.error(personErrorMessage(error, 'people.updateFailed')),
  });
}

/**
 * Suspend or reactivate. Prefer this to deleting for offboarding: a delete is
 * permanent and leaves every comment and issue the person authored pointing at
 * a user who no longer exists, while a suspended account resolves no
 * permission at all and keeps its history attributed.
 */
export function useSetUserActive() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiPatch<UserDto>(`/users/${id}/active`, { active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ ok: true }>(`/users/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
    onError: (error: unknown) => toast.error(personErrorMessage(error, 'people.deleteFailed')),
  });
}

/**
 * Admin resets another user's password directly (no email flow exists). The new
 * password isn't cached anywhere, so there's nothing to invalidate.
 * `PATCH /users/:id/password` needs `user.manage` *and* the person in reach.
 */
export function useResetUserPassword() {
  return useMutation({
    mutationFn: ({ id, newPassword }: { id: string; newPassword: string }) =>
      apiPatch<{ ok: true }>(`/users/${id}/password`, { newPassword }),
  });
}

/** The current user changes their own password (verifies the current one). */
export function useChangeMyPassword() {
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      apiPut<{ ok: true }>('/users/me/password', input),
  });
}

export interface UserProfileInput {
  expertise: string[];
  profileNote: string;
}

/** The current user edits the areas and note on their own profile. */
export function useUpdateMyProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UserProfileInput) => apiPut<UserDto>('/users/me/profile', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

/** The same edit on somebody else's profile — needs `user.manage`. */
export function useUpdateUserProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UserProfileInput }) =>
      apiPatch<UserDto>(`/users/${id}/profile`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
    onError: (error: unknown) => toast.error(personErrorMessage(error, 'people.updateFailed')),
  });
}

/**
 * The current user sets or clears their own avatar. Pass a URL (from `uploadMedia`)
 * to set it, or `null` to remove it. Returns the updated user so the caller can
 * push it into the auth context (`updateUser`) — the sidebar + profile update at once.
 */
export function useUpdateMyAvatar() {
  return useMutation({
    mutationFn: (avatarUrl: string | null) =>
      apiPut<UserDto>('/users/me/avatar', { avatarUrl }),
  });
}
