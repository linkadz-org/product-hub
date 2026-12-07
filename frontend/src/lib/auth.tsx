import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError, setToken } from './api';
import type { AuthResponse, MeDto, UserDto } from '@/types/dto';
import { Permission } from '@/types/enums';
import { t } from '@/i18n';

export interface AuthState {
  user: UserDto | null;
  loading: boolean;
  /** The caller's permission set exactly as `GET /auth/me` resolved it from the
   *  database a moment ago — never from the JWT, which lives 7 days and would
   *  delay a role edit by up to a week. `[]` when nobody is signed in, or when
   *  the backend failed to resolve the role (it is fail-closed, and so is this
   *  file: an empty set closes every gate). */
  permissions: string[];
  /** Ask for one permission by name. The five booleans below are shorthands for
   *  the handful of `has()` calls the app makes most; anything new should call
   *  `has()` with the permission it actually needs. */
  has: (permission: Permission) => boolean;
  /** Re-read `/auth/me` — for a screen that learns mid-session that the
   *  caller's role changed (the realtime editor being told it is read-only). */
  refreshPermissions: () => Promise<void>;
  /** Create/edit a roadmap's items. Reads `roadmap.write`, of which it is now
   *  an exact synonym — Docs, OKRs and Projects used to ride along on it and
   *  now read `doc.write` / `okr.write` / `project.write` themselves. */
  canWrite: boolean;
  /** Edit Delivery work items — test cases, bugs, tasks. Reads `issue.write`,
   *  of which it is an exact synonym. */
  canEditDelivery: boolean;
  /** Delivery management. Reads `team.manage`, of which it is now an exact
   *  synonym — Settings → Teams, the team share menu, and team rename/icon.
   *
   *  It no longer stands in for anything else: the cycles pages read
   *  `cycle.manage`, doc share/delete reads `doc.manage`, roadmap columns read
   *  `roadmap.manage`, and the workspace people list behind the assignee
   *  pickers reads **`user.read`** — `GET /v1/users` is
   *  `@Requires(Permission.USER_READ)`, not `user.read.detail`, which is the
   *  single-user `GET /users/:id`. */
  canManageDelivery: boolean;
  /** Settings → API keys / MCP — connect an assistant with their own key.
   *  Reads `apikey.manage`, of which it is an exact synonym. */
  canAccessIntegrations: boolean;
  /** New task / New bug. `issue.write` plus the read permission for that
   *  kind — the API refuses to create a kind the caller cannot read. */
  canCreateTask: boolean;
  canCreateBug: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    tenantName: string,
    name: string,
    email: string,
    password: string,
  ) => Promise<void>;
  logout: () => void;
  /** Replace the cached signed-in user — e.g. after a self-service change like a
   *  new avatar — so the sidebar and profile reflect it without a reload. */
  updateUser: (user: UserDto) => void;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

/**
 * The derived gates, as a pure function of the caller's resolved permission
 * set — the single place the whole app's permission logic lives, and the only
 * thing `auth.spec.ts` needs to exercise.
 *
 * No role string reaches this function any more. `isAdmin` was the last gate
 * that read one; each of its call sites now asks for the permission it
 * actually gates (`settings.manage`, `user.manage`, `roadmap.delete`,
 * `okr.delete`, `comment.moderate`, `savedview.manage`, …), so a tenant's
 * custom role can hold any of them without inheriting the rest.
 *
 * Fail-closed by construction: every gate is a membership test on
 * `permissions`, so an empty set (nobody signed in, or a role the backend
 * could not resolve) answers `false` everywhere.
 */
export function deriveGates(permissions: readonly string[]) {
  const has = (permission: Permission) => permissions.includes(permission);
  return {
    has,
    canWrite: has(Permission.ROADMAP_WRITE),
    canEditDelivery: has(Permission.ISSUE_WRITE),
    canManageDelivery: has(Permission.TEAM_MANAGE),
    canAccessIntegrations: has(Permission.APIKEY_MANAGE),
    // Creating a kind you cannot read files an issue you can never open again,
    // so the API refuses it (ISSUE_KIND_NOT_READABLE) — and the button hides.
    canCreateTask: has(Permission.ISSUE_WRITE) && has(Permission.ISSUE_READ_TASK),
    canCreateBug: has(Permission.ISSUE_WRITE) && has(Permission.ISSUE_READ_BUG),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDto | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  /**
   * Bumped by `logout()`. A `GET /auth/me` that started before a sign-out must
   * not apply its answer afterwards: `setUser(me)` on a signed-out session
   * resurrects it in React state — `ProtectedRoute` sees a user and renders the
   * whole app with a full permission set while the token is already gone, so
   * every request 401s. The hydration effect below models the same fix with its
   * own `cancelled` flag; this one has to outlive a single effect.
   */
  const sessionRef = useRef(0);

  // Hydrate the session from a stored token on first load.
  useEffect(() => {
    let cancelled = false;
    api
      .get('/auth/me')
      .then((res) => {
        if (cancelled) return;
        const me = res.data.data as MeDto;
        setUser(me);
        setPermissions(me.permissions ?? []);
      })
      .catch(() => {
        setToken(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * `POST /auth/login` and `/auth/register` answer with the user but *not* with
   * a permission set, so a freshly signed-in session would sit with `[]` — every
   * gate shut — until the next full page load. One `GET /auth/me` right after
   * the token is stored fills it in.
   *
   * If that call fails the sign-in **fails** rather than succeeding into a
   * fully read-only app with no error and no retry short of a manual reload.
   * (Worse still when `/auth/me` answers 401: the response interceptor clears
   * the token while `user` stays set, leaving a signed-in-looking session with
   * no token at all.) `signIn` below rolls the session back and rethrows, and
   * the login/register form renders the message.
   */
  async function loadPermissions() {
    const session = sessionRef.current;
    const res = await api.get('/auth/me');
    // Signed out while this was in flight — drop the answer (see sessionRef).
    if (sessionRef.current !== session) return;
    const me = res.data.data as MeDto;
    setUser(me);
    setPermissions(me.permissions ?? []);
  }

  /** Store the token, cache the user, resolve permissions — or undo all three. */
  async function signIn(data: AuthResponse) {
    setToken(data.token);
    setUser(data.user);
    try {
      await loadPermissions();
    } catch {
      logout();
      throw new Error(t('auth.permissionsFailed'));
    }
  }

  async function login(email: string, password: string) {
    const res = await api.post('/auth/login', { email, password });
    await signIn(res.data.data as AuthResponse);
  }

  async function register(
    tenantName: string,
    name: string,
    email: string,
    password: string,
  ) {
    const res = await api.post('/auth/register', {
      tenantName,
      name,
      email,
      password,
    });
    await signIn(res.data.data as AuthResponse);
  }

  function logout() {
    // Drops the file-session cookie, so this browser stops reading the
    // workspace's files too. Best-effort: signing out never waits on it.
    api.post('/auth/logout').catch(() => undefined);
    sessionRef.current += 1;
    setToken(null);
    setUser(null);
    setPermissions([]);
  }

  const { has, canWrite, canEditDelivery, canManageDelivery,
    canAccessIntegrations, canCreateTask, canCreateBug } = deriveGates(permissions);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        permissions,
        has,
        canWrite,
        canEditDelivery,
        canManageDelivery,
        canAccessIntegrations,
        canCreateTask,
        canCreateBug,
        login,
        register,
        logout,
        // A 401 here is the account itself going away — suspended mid-session,
        // which is exactly when the collab page calls this. The interceptor has
        // already dropped the token; signing out too is what takes the person
        // to the login screen instead of leaving a signed-in-looking app that
        // 401s on every click.
        refreshPermissions: () =>
          loadPermissions().catch((error: unknown) => {
            if (endsSession(error)) logout();
          }),
        updateUser: setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/** A failed request that means the session itself is over, not a blip. */
export const endsSession = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
