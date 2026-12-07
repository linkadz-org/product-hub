import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IPermissionUserPort } from '@application/permissions/permission-user.port';
import { UserDoc } from '../entities/user.schema';

/**
 * `IPermissionUserPort` over the existing `users` collection. Reuses the
 * model already registered by `InfrastructureUsersModule` — no second
 * Mongoose connection, no re-declared schema. The role "key" is simply the
 * user's `role` field.
 *
 * This is also the single choke point for suspension. A suspended user has no
 * resolvable role key, which is already the resolver's fail-closed branch, so
 * they are refused by every gated route without a second check anywhere else.
 */

/**
 * `$ne: false`, never `true`: user documents written before `isActive` existed
 * carry no such field, and `{ isActive: true }` would match none of them —
 * locking out every existing user the moment this deploys.
 */
const ACTIVE = { isActive: { $ne: false } } as const;
@Injectable()
export class PermissionUserAdapter implements IPermissionUserPort {
  constructor(@InjectModel('User') private readonly model: Model<UserDoc>) {}

  async findRoleKey(tenantId: string, userId: string): Promise<string | null> {
    // Mongoose strips `undefined` filter keys, so a missing tenantId/userId
    // would otherwise turn this into a lookup unscoped by tenant. Fail closed
    // structurally rather than rely on callers always supplying both.
    if (!tenantId || !userId) {
      return null;
    }
    const doc = await this.model
      .findOne({ _id: userId, tenantId, ...ACTIVE })
      .select({ role: 1 })
      .lean<Pick<UserDoc, 'role'>>()
      .exec();
    return doc ? doc.role : null;
  }

  /**
   * Active holders only. The last-admin invariant uses this to decide whether
   * anyone can still reach Settings; a suspended holder cannot, so counting
   * them would allow suspending the last active admin and locking the
   * workspace out of its own settings.
   */
  async countByRoleKey(tenantId: string, roleKey: string): Promise<number> {
    return this.model.countDocuments({ tenantId, role: roleKey, ...ACTIVE }).exec();
  }

  /** Suspended holders included — see `IPermissionUserPort.countAllByRoleKey`. */
  async countAllByRoleKey(tenantId: string, roleKey: string): Promise<number> {
    return this.model.countDocuments({ tenantId, role: roleKey }).exec();
  }

  /**
   * Deliberately *not* filtered by `isActive`: a suspended member still holds
   * the key, and leaving them on a role that no longer exists would resolve to
   * nothing if they were ever reactivated — a silent lockout surfacing weeks
   * later.
   */
  async reassignRole(tenantId: string, fromKey: string, toKey: string): Promise<void> {
    await this.model
      .updateMany({ tenantId, role: fromKey }, { $set: { role: toKey } })
      .exec();
  }
}
