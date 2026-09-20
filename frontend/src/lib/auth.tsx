import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api, setToken } from './api';
import type { AuthResponse, MeDto, UserDto } from '@/types/dto';
import { Permission, Role } from '@/types/enums';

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
  /** Workspace admin: people, settings, and deleting Roadmaps/OKRs.
   *
   *  **The one gate that is still the role string**, deliberately. Its call
   *  sites gate genuinely different powers — `settings.manage`, `user.manage`,
   *  `roadmap.delete`, `okr.delete`, `comment.moderate` — so collapsing it onto
   *  any single permission would hand every holder of that one permission all
   *  the others. Each call site migrates to the permission it actually gates;
   *  until then this stays `role === 'admin'`, which is what it has always
   *  meant, and a tenant's custom role can never satisfy it. */
  isAdmin: boolean;
  /** Create/edit Planning content. Reads `roadmap.write`.
   *
   *  Its call sites are not all roadmaps — Docs, OKRs and Projects ride along
   *  on it too and want `doc.write` / `okr.write` / `project.write`. Under the
   *  five seeded roles all four are the same set, so this is behaviour-neutral
   *  today; splitting the call sites is pending. */
  canWrite: boolean;
  /** Edit Delivery work items — test cases, bugs, tasks. Reads `issue.write`,
   *  of which it is an exact synonym. */
  canEditDelivery: boolean;
  /** Delivery management. Reads `team.manage` — Settings → Teams, the team
   *  share menu, team rename/icon, and the workspace people list behind
   *  assignee pickers.
   *
   *  The cycles pages (goals, insights) ride along on it and want
   *  `cycle.manage`; same set under the seeded roles, split pending. */
  canManageDelivery: boolean;
  /** Settings → API keys / MCP — connect an assistant with their own key.
   *  Reads `apikey.manage`, of which it is an exact synonym. */
  canAccessIntegrations: boolean;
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
 * The derived gates, as a pure function of the caller's role key and their
 * resolved permission set — the single place the whole app's permission logic
 * lives, and the only thing `auth.spec.ts` needs to exercise.
 *
 * Fail-closed by construction: every gate but `isAdmin` is a membership test on
 * `permissions`, so an empty set (nobody signed in, or a role the backend could
 * not resolve) answers `false` everywhere. `isAdmin` is fail-closed explicitly —
 * a role key of `admin` with no permissions resolved is a broken session, not an
 * administrator.
 */
export function deriveGates(role: string | undefined, permissions: readonly string[]) {
  const has = (permission: Permission) => permissions.includes(permission);
  return {
    has,
    isAdmin: permissions.length > 0 && role === Role.ADMIN,
    canWrite: has(Permission.ROADMAP_WRITE),
    canEditDelivery: has(Permission.ISSUE_WRITE),
    canManageDelivery: has(Permission.TEAM_MANAGE),
    canAccessIntegrations: has(Permission.APIKEY_MANAGE),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDto | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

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
   * the token is stored fills it in. If that call fails the session stays
   * fail-closed (signed in, read-only) rather than guessing.
   */
  async function loadPermissions() {
    try {
      const res = await api.get('/auth/me');
      const me = res.data.data as MeDto;
      setUser(me);
      setPermissions(me.permissions ?? []);
    } catch {
      setPermissions([]);
    }
  }

  async function login(email: string, password: string) {
    const res = await api.post('/auth/login', { email, password });
    const data = res.data.data as AuthResponse;
    setToken(data.token);
    setUser(data.user);
    await loadPermissions();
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
    const data = res.data.data as AuthResponse;
    setToken(data.token);
    setUser(data.user);
    await loadPermissions();
  }

  function logout() {
    setToken(null);
    setUser(null);
    setPermissions([]);
  }

  const { has, isAdmin, canWrite, canEditDelivery, canManageDelivery,
    canAccessIntegrations } = deriveGates(user?.role, permissions);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        permissions,
        has,
        isAdmin,
        canWrite,
        canEditDelivery,
        canManageDelivery,
        canAccessIntegrations,
        login,
        register,
        logout,
        updateUser: setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
