import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Lock, Pencil, Trash2, TriangleAlert } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  Field,
  Input,
  Select,
  Switch,
  Textarea,
} from '@/components/ui';
import { RowsSkeleton } from '@/components/Skeletons';
import { PageHeader } from '@/layouts/headers/PageHeader';
import { CenteredPageLayout } from '@/layouts/shared';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { Permission } from '@/types/enums';
import {
  useCreateRole,
  useDeleteRole,
  useRoles,
  useUpdateRole,
  roleErrorMessage,
  suggestRoleKey,
  type RoleDto,
} from '@/features/roles/api';
import {
  CUSTOM,
  PERMISSION_AREAS,
  PERMISSION_SWITCHES,
  areaPermissions,
  fromLevels,
  permissionLabelKey,
  toLevels,
  toggleRawPermission,
  type LevelSelection,
} from './role-levels';

/** `{n} members`, or the two singular/zero forms — `t()` does no pluralising. */
function memberLabel(n: number): string {
  if (n === 0) return t('roles.noMembers');
  if (n === 1) return t('roles.member');
  return t('roles.members').replace('{n}', String(n));
}

/**
 * A role is within the caller's reach when they hold every permission it
 * holds — the same rule the API applies (`assertWithinReach`). Outside it, the
 * API refuses any edit, duplicate or delete, so the buttons say so up front.
 */
function inReach(role: RoleDto, has: (p: Permission) => boolean): boolean {
  return role.permissions.every((p) => has(p as Permission));
}

/**
 * Would anybody still be able to reach workspace settings once `pending` is
 * saved? The same rule as the backend's `hasSurvivingAdmin`: at least one role
 * that grants `settings.manage` and has at least one member. Computed here so
 * the admin is warned **before** pressing Save, rather than reading
 * `ROLE_LAST_ADMIN` back from the server afterwards. The server is still the
 * authority — Save stays enabled.
 */
function wouldLockOut(roles: RoleDto[], pendingKey: string, pendingPermissions: string[]): boolean {
  const after = roles.map((r) =>
    r.key === pendingKey ? { ...r, permissions: pendingPermissions } : r,
  );
  // A role being duplicated is not in the list yet and has no members, so it
  // can never be the one keeping the workspace reachable — nothing to add.
  return !after.some(
    (r) => r.permissions.includes(Permission.SETTINGS_MANAGE) && r.userCount > 0,
  );
}

/**
 * One area's level picker. Up to six options — Issues runs None · View · Edit ·
 * Delete tasks · Delete bugs · Full — plus a **Custom** chip that appears only
 * while the stored set matches no level. Custom is shown selected and cannot
 * be chosen — it is a statement about what is stored, not an option. Picking a real level is the admin
 * explicitly overwriting it, and the hint below says so.
 *
 * There is no toggle-group primitive in the kit (see `IssuesPage`'s
 * `KindSwitch`), so it is buttons; `flex-wrap` + `max-w-full` is what makes
 * six of them survive phone width — the row stacks below `sm` and the chips
 * wrap onto a second line rather than scrolling sideways.
 */
function LevelPicker({
  labels,
  value,
  onChange,
}: {
  labels: string[];
  value: number | typeof CUSTOM;
  onChange: (level: number) => void;
}) {
  const isCustom = value === CUSTOM;
  return (
    <div className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5">
      {labels.map((label, level) => {
        const active = value === level;
        return (
          <button
            key={label}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(level)}
            className={cn(
              'rounded-md px-2.5 py-1 text-sm font-medium transition-colors',
              active
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        );
      })}
      {isCustom && (
        <span
          aria-current="true"
          className="cursor-default rounded-md bg-warning/15 px-2.5 py-1 text-sm font-medium text-warning"
        >
          {t('roles.level.custom')}
        </span>
      )}
    </div>
  );
}

/**
 * A permission's short name with its identifier beneath it. The name is what
 * an admin reads; the identifier stays because the Advanced disclosure's whole
 * job is showing what is literally stored on the role.
 */
function PermissionLabel({ permission }: { permission: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate">{t(permissionLabelKey(permission))}</span>
      <code className="block truncate text-[11px] text-muted-foreground">{permission}</code>
    </span>
  );
}

interface EditorProps {
  /** The role being edited, or the one being duplicated. */
  role: RoleDto;
  /** Duplicating creates a new role; editing patches this one. */
  mode: 'edit' | 'duplicate';
  roles: RoleDto[];
  onClose: () => void;
}

function RoleEditorDialog({ role, mode, roles, onClose }: EditorProps) {
  const duplicating = mode === 'duplicate';
  const [name, setName] = useState(
    duplicating ? t('roles.copyName').replace('{name}', role.name) : role.name,
  );
  const [description, setDescription] = useState(role.description);
  const [selection, setSelection] = useState<LevelSelection>(() => toLevels(role.permissions));
  // Only the duplicate flow has a key to choose: an existing role's key is
  // frozen (renaming changes `name`, never `key`), so editing never shows it.
  const [key, setKey] = useState(() =>
    duplicating ? suggestRoleKey(role.name, roles.map((r) => r.key)) : role.key,
  );
  // The suggested key follows the name until someone types in the key field;
  // after that it is theirs.
  const [keyTouched, setKeyTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // The error renders at the top of a long dialog, usually scrolled out of
  // sight when Save is pressed — without this, Save looks like it did nothing.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [error]);

  function changeName(value: string) {
    setName(value);
    setError(null);
    if (duplicating && !keyTouched) {
      setKey(suggestRoleKey(value, roles.map((r) => r.key)));
    }
  }

  function changeKey(value: string) {
    setKey(value);
    setKeyTouched(true);
    setError(null);
  }

  /** Everything the dialog opened with — name, description and levels alike. */
  function discard() {
    setName(duplicating ? t('roles.copyName').replace('{name}', role.name) : role.name);
    setDescription(role.description);
    setSelection(toLevels(role.permissions));
    setKey(duplicating ? suggestRoleKey(role.name, roles.map((r) => r.key)) : role.key);
    setKeyTouched(false);
    setError(null);
  }

  const create = useCreateRole();
  const update = useUpdateRole();
  const saving = create.isPending || update.isPending;

  const permissions = useMemo(() => fromLevels(selection), [selection]);
  // Duplicating adds a role rather than changing one, so nothing existing
  // loses `settings.manage` — only an edit can lock the workspace out.
  const lockout = !duplicating && wouldLockOut(roles, role.key, permissions);

  function setLevel(areaKey: string, level: number) {
    setError(null);
    setSelection((s) => ({ ...s, levels: { ...s.levels, [areaKey]: level } }));
  }

  function setSwitch(permission: string, on: boolean) {
    setError(null);
    setSelection((s) => ({ ...s, switches: { ...s.switches, [permission]: on } }));
  }

  function save() {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    const onError = (e: unknown) => setError(roleErrorMessage(e));

    if (duplicating) {
      create.mutate(
        {
          key: key.trim(),
          name: trimmed,
          description: description.trim(),
          permissions,
        },
        { onSuccess: onClose, onError },
      );
    } else {
      update.mutate(
        { key: role.key, input: { name: trimmed, description: description.trim(), permissions } },
        { onSuccess: onClose, onError },
      );
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={
        duplicating
          ? t('roles.duplicate')
          : t('roles.editTitle').replace('{name}', role.name)
      }
      className="max-w-3xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            onClick={discard}
            disabled={saving}
          >
            {t('roles.discardChanges')}
          </Button>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button onClick={save} disabled={saving || !name.trim() || !key.trim()}>
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {role.isSystem && !duplicating && (
          <Alert>
            <Lock className="size-4" />
            <AlertDescription>{t('roles.systemLock')}</AlertDescription>
          </Alert>
        )}

        {lockout && (
          <Alert variant="warning">
            <TriangleAlert className="size-4" />
            <AlertDescription>{t('roles.lockoutWarning')}</AlertDescription>
          </Alert>
        )}

        {error && (
          <div ref={errorRef}>
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('roles.name')} htmlFor="role-name">
            <Input id="role-name" value={name} onChange={(e) => changeName(e.target.value)} />
          </Field>
          {duplicating && (
            <Field label={t('roles.key')} htmlFor="role-key">
              <Input
                id="role-key"
                value={key}
                onChange={(e) => changeKey(e.target.value)}
                spellCheck={false}
              />
              <p className="text-xs text-muted-foreground">{t('roles.keyHint')}</p>
            </Field>
          )}
          <Field label={t('roles.description')} htmlFor="role-description">
            <Textarea
              id="role-description"
              rows={2}
              value={description}
              placeholder={t('roles.descriptionHint')}
              onChange={(e) => {
                setDescription(e.target.value);
                setError(null);
              }}
            />
          </Field>
        </div>

        <section className="space-y-1">
          <h3 className="text-sm font-semibold">{t('roles.access')}</h3>
          <p className="text-xs text-muted-foreground">{t('roles.accessHint')}</p>
          <div className="divide-y rounded-xl border">
            {PERMISSION_AREAS.map((area) => {
              const value = selection.levels[area.key];
              const held = selection.custom[area.key] ?? [];
              return (
                <div key={area.key} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <span className="text-sm font-medium">{t(area.labelKey)}</span>
                    {value === CUSTOM && (
                      <p className="mt-0.5 text-xs text-warning">
                        {t('roles.customHint').replace('{permissions}', held.join(', '))}
                      </p>
                    )}
                  </div>
                  <LevelPicker
                    labels={area.levels.map((l) => t(l.labelKey))}
                    value={value}
                    onChange={(level) => setLevel(area.key, level)}
                  />
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-1">
          <h3 className="text-sm font-semibold">{t('roles.switchesTitle')}</h3>
          <p className="text-xs text-muted-foreground">{t('roles.switchesHint')}</p>
          <div className="grid gap-x-6 gap-y-3 rounded-xl border p-3 sm:grid-cols-2">
            {PERMISSION_SWITCHES.map((s) => (
              <label
                key={s.permission}
                className="flex cursor-pointer items-center justify-between gap-3 text-sm"
              >
                <span className="min-w-0">{t(permissionLabelKey(s.permission))}</span>
                <Switch
                  checked={!!selection.switches[s.permission]}
                  onCheckedChange={(on) => setSwitch(s.permission, on)}
                />
              </label>
            ))}
          </div>
        </section>

        {/* Collapsed by default: the levels are the screen, and the raw list is
            the escape hatch for the role a level doesn't fit. Ticking a box
            here moves its area to Custom unless the result happens to land
            exactly on a level (`toggleRawPermission`). Each row carries the
            permission's short name — the same string its switch uses — over
            the identifier, which stays because this list's job is showing what
            is literally stored. */}
        <details className="rounded-xl border">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
            {t('roles.advanced')}
          </summary>
          <div className="space-y-4 border-t px-3 py-3">
            <p className="text-xs text-muted-foreground">{t('roles.advancedHint')}</p>
            {PERMISSION_AREAS.map((area) => (
              <div key={area.key}>
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">
                  {t(area.labelKey)}
                </p>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {areaPermissions(area).map((p) => (
                    <label key={p} className="flex cursor-pointer items-start gap-2 text-xs">
                      <Checkbox
                        className="mt-0.5 shrink-0"
                        checked={permissions.includes(p)}
                        onCheckedChange={(on) => {
                          setError(null);
                          setSelection((s) => toggleRawPermission(s, p, on === true));
                        }}
                      />
                      <PermissionLabel permission={p} />
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">
                {t('roles.switchesTitle')}
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {PERMISSION_SWITCHES.map((s) => (
                  <label key={s.permission} className="flex cursor-pointer items-start gap-2 text-xs">
                    <Checkbox
                      className="mt-0.5 shrink-0"
                      checked={!!selection.switches[s.permission]}
                      onCheckedChange={(on) => setSwitch(s.permission, on === true)}
                    />
                    <PermissionLabel permission={s.permission} />
                  </label>
                ))}
              </div>
            </div>
          </div>
        </details>
      </div>
    </Dialog>
  );
}

function DeleteRoleDialog({
  role,
  roles,
  onClose,
}: {
  role: RoleDto;
  roles: RoleDto[];
  onClose: () => void;
}) {
  const remove = useDeleteRole();
  const { has } = useAuth();
  // Only roles the caller could have granted — moving members onto a role is
  // granting it, and the API refuses one outside their reach.
  const others = roles.filter((r) => r.key !== role.key && inReach(r, has));
  // Nothing preselected. Defaulting to the first role in the list meant Admin,
  // so one hurried click promoted every member of the deleted role to Admin.
  const [replacement, setReplacement] = useState('');
  const [error, setError] = useState<string | null>(null);
  const needsReplacement = role.userCount > 0;

  function confirm() {
    if (remove.isPending) return;
    if (needsReplacement && !replacement) {
      setError(t('roles.replacementRequired'));
      return;
    }
    setError(null);
    remove.mutate(
      { key: role.key, replacementRoleKey: needsReplacement ? replacement : undefined },
      { onSuccess: onClose, onError: (e) => setError(roleErrorMessage(e)) },
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('roles.deleteTitle').replace('{name}', role.name)}
      className="max-w-md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={remove.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={confirm}
            disabled={remove.isPending || (needsReplacement && !replacement)}
          >
            {t('common.delete')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">{t('roles.deleteConfirm')}</p>
        {needsReplacement && (
          <Field label={t('roles.replacement')}>
            <p className="mb-2 text-xs text-muted-foreground">
              {role.userCount === 1
                ? t('roles.deleteInUseOne')
                : t('roles.deleteInUse').replace('{n}', String(role.userCount))}
            </p>
            {others.length === 0 ? (
              <p className="text-xs text-warning">{t('roles.noReplacement')}</p>
            ) : (
              <Select
                value={replacement}
                onValueChange={setReplacement}
                placeholder={t('roles.chooseReplacement')}
                options={others.map((r) => ({ value: r.key, label: r.name }))}
                aria-label={t('roles.replacement')}
              />
            )}
          </Field>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

/**
 * **More → Roles** — the workspace's access model, one row per role.
 *
 * Gated on `settings.manage`, matching `@Requires(Permission.SETTINGS_MANAGE)`
 * on all four `/v1/roles` routes: asking for the permission the API asks for
 * means a tenant's custom role can be given role administration without also
 * inheriting everything else the old `admin` string implied.
 *
 * No "New role" button by design — a role starts life as a **Duplicate** of
 * one that already works, so nobody builds a permission set from an empty
 * sheet.
 */
export function AdminRolesPage() {
  const { has } = useAuth();
  const canManageRoles = has(Permission.SETTINGS_MANAGE);
  const { data, isLoading, isError } = useRoles(canManageRoles);
  const [editing, setEditing] = useState<{ role: RoleDto; mode: 'edit' | 'duplicate' } | null>(
    null,
  );
  const [deleting, setDeleting] = useState<RoleDto | null>(null);

  if (!canManageRoles) {
    return (
      <CenteredPageLayout>
        <PageHeader title={t('roles.title')} />
        <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          {t('roles.adminsOnly')}
        </div>
      </CenteredPageLayout>
    );
  }

  const roles = data ?? [];

  return (
    <CenteredPageLayout>
      <PageHeader title={t('roles.title')} />

      <Card>
        <CardHeader>
          <CardTitle>{t('roles.listTitle')}</CardTitle>
          <CardDescription>{t('roles.listHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <RowsSkeleton rows={5} />
          ) : isError ? (
            <Alert variant="destructive">
              <AlertDescription>{t('roles.loadFailed')}</AlertDescription>
            </Alert>
          ) : roles.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('roles.empty')}</p>
          ) : (
            <div className="divide-y rounded-xl border">
              {roles.map((role) => {
                const reachable = inReach(role, has);
                const lockedTitle = reachable ? undefined : t('roles.outOfReach');
                return (
                <div
                  key={role.key}
                  className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{role.name}</span>
                      <Badge variant="secondary" className="shrink-0 font-normal">
                        {memberLabel(role.userCount)}
                      </Badge>
                    </div>
                    {role.description && (
                      <p className="mt-0.5 text-sm text-muted-foreground">{role.description}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!reachable}
                      title={lockedTitle}
                      onClick={() => setEditing({ role, mode: 'edit' })}
                    >
                      <Pencil className="mr-1.5 size-3.5" />
                      {t('common.edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!reachable}
                      title={lockedTitle}
                      onClick={() => setEditing({ role, mode: 'duplicate' })}
                    >
                      <Copy className="mr-1.5 size-3.5" />
                      {t('roles.duplicate')}
                    </Button>
                    {/* A system role is editable but never deletable — the
                        button stays visible and disabled, with the reason on
                        hover, so the rule is legible rather than invisible. */}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      disabled={!role.isDeletable || !reachable}
                      title={role.isDeletable ? lockedTitle : t('roles.deleteSystemLocked')}
                      onClick={() => setDeleting(role)}
                    >
                      <Trash2 className="size-3.5" />
                      <span className="sr-only">{t('common.delete')}</span>
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {editing && (
        <RoleEditorDialog
          key={`${editing.mode}:${editing.role.key}`}
          role={editing.role}
          mode={editing.mode}
          roles={roles}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteRoleDialog role={deleting} roles={roles} onClose={() => setDeleting(null)} />
      )}
    </CenteredPageLayout>
  );
}
