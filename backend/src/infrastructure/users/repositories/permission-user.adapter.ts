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
 */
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
      .findOne({ _id: userId, tenantId })
      .select({ role: 1 })
      .lean<Pick<UserDoc, 'role'>>()
      .exec();
    return doc ? doc.role : null;
  }

  async countByRoleKey(tenantId: string, roleKey: string): Promise<number> {
    return this.model.countDocuments({ tenantId, role: roleKey }).exec();
  }

  async reassignRole(tenantId: string, fromKey: string, toKey: string): Promise<void> {
    await this.model
      .updateMany({ tenantId, role: fromKey }, { $set: { role: toKey } })
      .exec();
  }
}
