import { Schema } from 'mongoose';
import { v4 as uuid } from 'uuid';
import { FavouriteKind } from '@application/favourites/domain/favourite-kind.enum';
import { FavouriteRef } from '@application/favourites/domain/favourite.ref';
import { TaskStatusConfig } from '@application/tasks/domain/enums/task.enums';

export interface UserDoc {
  _id: string;
  tenantId: string;
  email: string;
  name: string;
  passwordHash: string;
  // Tenant-scoped role key — not the fixed `Role` enum. See UserProps.
  role: string;
  avatarUrl: string | null;
  expertise: string[];
  profileNote: string;
  isActive: boolean;
  inboxSeenAt: Date | null;
  lastActiveAt: Date | null;
  favourites: FavouriteRef[];
  personalStatuses: TaskStatusConfig[];
  readInboxKeys: string[];
  createdAt: Date;
  updatedAt: Date;
}

/** A pinned entity, stored inline on the user (a small, bounded per-user list). */
const FavouriteRefSchema = new Schema<FavouriteRef>(
  {
    kind: { type: String, enum: Object.values(FavouriteKind), required: true },
    refId: { type: String, required: true },
    title: { type: String, required: true },
    roadmapId: { type: String, default: undefined },
    teamId: { type: String, default: undefined },
    // Mongoose strips anything a subdocument schema doesn't declare, so leaving
    // this out didn't just skip a field — a pinned bug came back from the DB
    // without its kind and the sidebar drew it with the task icon.
    issueKind: { type: String, default: undefined },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

/** One column of a user's private personal board, stored inline on the user. */
const PersonalStatusSchema = new Schema<TaskStatusConfig>(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    color: { type: String, required: true },
  },
  { _id: false },
);

export const UserSchema = new Schema<UserDoc>(
  {
    _id: { type: String, default: () => uuid() },
    tenantId: { type: String, required: true, index: true },
    // Email is globally unique so login can resolve the tenant from the account.
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 190,
    },
    name: { type: String, required: true, maxlength: 120 },
    passwordHash: { type: String, required: true },
    // No `enum:` — role keys are tenant-defined data (admin-editable), checked
    // for existence in the tenant's roles collection at write time by the
    // use-case, not by a fixed schema constraint. Dropping `enum` here needed
    // no migration: it only removes a write-time constraint, and every value
    // already stored (one of the five seeded keys) stays valid.
    role: { type: String, default: 'tester' },
    // Absent means active, so existing documents need no backfill. Queried as
    // `{ $ne: false }` throughout — see `PermissionUserAdapter`.
    isActive: { type: Boolean, default: true },
    // Avatar image URL from cloud storage; null (the default) shows initials.
    avatarUrl: { type: String, default: null },
    // Absent on accounts that predate them and read as empty — no backfill.
    expertise: { type: [String], default: [] },
    profileNote: { type: String, default: '' },
    inboxSeenAt: { type: Date, default: null },
    // Last time this account made an authenticated request ("last online" in
    // Settings → People). Written *only* by `touchLastActive`, never by a normal
    // save — see the repository for why. null = never seen since the field shipped.
    lastActiveAt: { type: Date, default: null },
    favourites: { type: [FavouriteRefSchema], default: [] },
    // Empty by default; the entity fills in DEFAULT_TASK_STATUSES on read so an
    // account that predates this field still gets the three starter columns.
    personalStatuses: { type: [PersonalStatusSchema], default: [] },
    readInboxKeys: { type: [String], default: [] },
  },
  { timestamps: true },
);
