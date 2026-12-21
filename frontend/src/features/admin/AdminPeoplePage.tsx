import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import {
  Badge,
  Button,
  Menu,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { TableSkeleton } from '@/components/Skeletons';
import { UserAvatar } from '@/components/UserAvatar';
import { formatDateTime, timeAgo } from '@/lib/format';
import { t } from '@/i18n';
import { PageHeader } from '@/layouts/headers/PageHeader';
import { Permission, ROLE_LABEL, Role } from '@/types/enums';
import { roleOptionsFor } from '@/lib/roleLabel';
import {
  personErrorMessage,
  useDeleteUser,
  useSetUserActive,
  useUpdateUser,
  useUsers,
} from '@/features/users/api';
import { useRoles } from '@/features/roles/api';
import { InvitePersonDialog } from '@/features/users/InvitePersonDialog';
import { CenteredPageLayout } from '@/layouts/shared';
import { ResetPasswordDialog } from '@/features/admin/ResetPasswordDialog';
import { EditProfileDialog } from '@/features/admin/EditProfileDialog';
import type { UserDto } from '@/types/dto';

/** Anyone seen this recently is treated as here *now*. The stamp is throttled to
 *  one write a minute, so a tighter window would just show "1m ago" to someone
 *  who is plainly still typing. */
const ONLINE_WITHIN_MS = 5 * 60_000;

/**
 * "Last online" for one person: a green dot while they're around, otherwise how
 * long ago, with the exact timestamp on hover. `null` means the account hasn't
 * been seen since the field shipped — not that they've never signed in.
 */
function LastOnline({ at }: { at?: string | null }) {
  if (!at) return <span className="text-muted-foreground">{t('people.neverOnline')}</span>;

  const isOnline = Date.now() - new Date(at).getTime() < ONLINE_WITHIN_MS;
  return (
    <span
      title={formatDateTime(at)}
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap',
        isOnline ? 'text-foreground' : 'text-muted-foreground',
      )}
    >
      {isOnline && <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />}
      {isOnline ? t('people.online') : timeAgo(at)}
    </span>
  );
}

export function AdminPeoplePage() {
  // Inviting, editing a role, resetting a password and removing a member are
  // all `user.manage` (users.controller.ts:140,172,202,219). The list itself is
  // the laxer `user.read`, but it is unreachable without the page.
  const { user, has } = useAuth();
  const canManageUsers = has(Permission.USER_MANAGE);
  const { data, isLoading } = useUsers({ limit: 100 }, canManageUsers);
  // The picker must offer every role this workspace actually has, not the five
  // `Role` enum values — a tenant's custom role is a first-class choice. The
  // roles API is `@Requires(settings.manage)`, which `user.manage` does not
  // imply, so the request is gated on it and the enum stays as the fallback
  // for an admin who can manage people but not settings.
  const { data: tenantRoles } = useRoles(has(Permission.SETTINGS_MANAGE));
  const updateUser = useUpdateUser();
  const deleteUser = useDeleteUser();
  const setUserActive = useSetUserActive();

  /**
   * The options for one person's role picker. Whatever role they hold today is
   * always among them: a role the list doesn't carry (a custom role an admin
   * without `settings.manage` can't fetch, or one deleted out from under a
   * stale page) would otherwise render blank, and re-saving would silently
   * move them onto whichever option merely looks selected.
   */
  function roleOptions(current: string) {
    if (tenantRoles?.length) return roleOptionsFor(current, tenantRoles);
    // Without settings.manage the tenant's roles can't be fetched; the
    // built-ins are the best list there is, and an unknown key stays as-is.
    const base = Object.values(Role).map((r) => ({ value: r as string, label: ROLE_LABEL[r] }));
    return base.some((o) => o.value === current)
      ? base
      : [{ value: current, label: ROLE_LABEL[current] ?? current }, ...base];
  }

  const [open, setOpen] = useState(false);
  const [profileUser, setProfileUser] = useState<UserDto | null>(null);
  const [resetUser, setResetUser] = useState<{ id: string; name: string } | null>(null);

  if (!canManageUsers)
    return (
      <CenteredPageLayout>
        <PageHeader title={t('people.title')} />
        <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          {t('errors.permissionDenied')}
        </div>
      </CenteredPageLayout>
    );

  const users = data?.items ?? [];

  return (
    <CenteredPageLayout>
      <PageHeader
        title={t('people.title')}
        actions={<Button onClick={() => setOpen(true)}>+ {t('people.invite')}</Button>}
      />

      {isLoading ? (
        <TableSkeleton rows={6} cols={4} />
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('people.name')}</TableHead>
                <TableHead>{t('people.email')}</TableHead>
                <TableHead>{t('people.role')}</TableHead>
                {/* Below sm the table would overflow, so this column folds into
                    the name cell instead of being lost to a sideways scroll. */}
                <TableHead className="hidden sm:table-cell">{t('people.lastOnline')}</TableHead>
                <TableHead aria-label="actions" className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-3">
                      {/* Same tinted disc the assignee picker draws, so a person
                          is the same colour here as wherever they're assigned. */}
                      <UserAvatar
                        tint
                        seed={u.id}
                        name={u.name}
                        email={u.email}
                        src={u.avatarUrl}
                        className="size-8 shrink-0"
                        fallbackClassName="text-xs"
                      />
                      <div className="min-w-0">
                        <span
                          className={cn(
                            'block truncate',
                            u.isActive === false && 'text-muted-foreground line-through',
                          )}
                        >
                          {u.name}
                        </span>
                        {u.isActive === false && (
                          <span className="mt-0.5 inline-block rounded border border-border px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            {t('people.suspended')}
                          </span>
                        )}
                        <span className="block text-xs font-normal sm:hidden">
                          <LastOnline at={u.lastActiveAt} />
                        </span>
                        {!!u.expertise?.length && (
                          <div className="mt-1 flex max-w-xs flex-wrap gap-1">
                            {u.expertise.map((area) => (
                              <Badge key={area} variant="secondary" className="font-normal">
                                {area}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {u.profileNote && (
                          <p
                            title={u.profileNote}
                            className="mt-1 line-clamp-2 max-w-xs whitespace-normal text-xs font-normal text-muted-foreground"
                          >
                            {u.profileNote}
                          </p>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{u.email}</TableCell>
                  <TableCell>
                    <div className="w-36">
                      <Select
                        value={u.role}
                        disabled={u.id === user?.id}
                        onValueChange={(v) =>
                          updateUser.mutate({ id: u.id, input: { role: v as Role } })
                        }
                        options={roleOptions(u.role)}
                      />
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm sm:table-cell">
                    <LastOnline at={u.lastActiveAt} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Menu
                      align="right"
                      triggerClassName="size-8 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      trigger={<MoreHorizontal className="size-4" />}
                      items={[
                        {
                          label: t('people.editProfile'),
                          closeOnSelect: true,
                          onClick: () => setProfileUser(u),
                        },
                        {
                          label: t('people.resetPassword'),
                          closeOnSelect: true,
                          onClick: () => setResetUser({ id: u.id, name: u.name }),
                        },
                        // Suspension before deletion, and never on yourself:
                        // it binds at once and needs somebody else to undo.
                        ...(u.id !== user?.id
                          ? [
                              {
                                label:
                                  u.isActive === false
                                    ? t('people.reactivate')
                                    : t('people.suspend'),
                                closeOnSelect: true,
                                onClick: () => {
                                  const active = u.isActive === false;
                                  if (!active && !confirm(t('people.confirmSuspend'))) return;
                                  setUserActive.mutate(
                                    { id: u.id, active },
                                    {
                                      // The refusals here are the point —
                                      // "that is the last person who can reach
                                      // Settings" is not something to swallow.
                                      onError: (error: unknown) =>
                                        toast.error(personErrorMessage(error, 'people.suspendFailed')),
                                    },
                                  );
                                },
                              },
                            ]
                          : []),
                        ...(u.id !== user?.id
                          ? [
                              {
                                label: t('people.remove'),
                                danger: true,
                                closeOnSelect: true,
                                onClick: () => {
                                  if (confirm(t('people.confirmDelete'))) deleteUser.mutate(u.id);
                                },
                              },
                            ]
                          : []),
                      ]}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* The same dialog the assignee picker's "Invite people via email" opens. */}
      <InvitePersonDialog open={open} onClose={() => setOpen(false)} />

      <EditProfileDialog user={profileUser} onClose={() => setProfileUser(null)} />

      <ResetPasswordDialog user={resetUser} open={!!resetUser} onClose={() => setResetUser(null)} />
    </CenteredPageLayout>
  );
}
