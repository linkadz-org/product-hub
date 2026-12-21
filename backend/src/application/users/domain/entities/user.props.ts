import { UniqueEntityID } from '@core/domain';
import { FavouriteRef } from '@application/favourites/domain/favourite.ref';
import { TaskStatusConfig } from '@application/tasks/domain/enums/task.enums';

export interface UserProps {
  id: UniqueEntityID;
  tenantId: string;
  email: string;
  name: string;
  passwordHash: string;
  /** Tenant-scoped role key — not the fixed `Role` enum. Existence is checked
   *  against the tenant's roles collection by the use-case, not here. */
  role: string;
  /** Public URL of the user's avatar (stored in cloud storage), or null for the
   *  initials fallback. Set self-service via `PUT users/me/avatar`. */
  avatarUrl?: string | null;
  /** The areas this person covers ("Budget", "Ad groups") — what work is divided
   *  by. Optional, and absent means none set. */
  expertise?: string[];
  /** Free-text note on their strengths, shown beside `expertise`. */
  profileNote?: string;
  /**
   * Whether this account may still sign in and resolve permissions.
   *
   * Suspension is the third offboarding option: a hard delete orphans every
   * comment and issue the person authored, and demoting to Guest still reads
   * the whole workspace. A suspended user resolves to no role key at all —
   * see `PermissionUserAdapter` — so every gated route refuses them while
   * their authored history stays intact and attributed.
   *
   * Optional, and absent means active: documents predating the field must not
   * read as suspended.
   */
  isActive?: boolean;
  inboxSeenAt?: Date | null;
  /** When this account last made an authenticated request. Read-only here — it's
   *  stamped straight onto the document by `IUserRepository.touchLastActive`, so
   *  the entity carries it for display but never writes it. */
  lastActiveAt?: Date | null;
  /** Entities this user has pinned to their sidebar (newest first). */
  favourites: FavouriteRef[];
  /**
   * The columns of this user's *private personal board* (`/tasks/personal`).
   * Owned entirely by the user — unlike team statuses there are no protected
   * built-ins. Seeded from `DEFAULT_TASK_STATUSES` for every account.
   */
  personalStatuses: TaskStatusConfig[];
  /** Keys of inbox notifications this user has read (see GetInboxUseCase). */
  readInboxKeys: string[];
  createdAt: Date;
  updatedAt: Date;
}
