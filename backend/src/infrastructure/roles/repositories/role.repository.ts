import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isPermission } from '@core/interfaces';
import { IRoleRepository } from '@application/roles/repositories/role.repository';
import { RoleEntity } from '@application/roles/domain/entities/role.entity';
import { RoleDoc } from '../entities/role.schema';

@Injectable()
export class RoleRepository implements IRoleRepository {
  constructor(@InjectModel('Role') private readonly model: Model<RoleDoc>) {}

  private toDomain(doc: RoleDoc): RoleEntity {
    return RoleEntity.create({
      id: doc._id,
      tenantId: doc.tenantId,
      key: doc.key,
      name: doc.name,
      description: doc.description,
      // Reads are tolerant of drift between stored permission strings and the
      // current catalogue (a permission removed in a later release, a manual
      // DB edit, a rollback): drop anything `RoleEntity.create` would reject
      // rather than let the whole document — and every request for this
      // tenant — fail. Writes stay strict via `RoleEntity.setPermissions`.
      permissions: doc.permissions.filter(isPermission),
      isSystem: doc.isSystem,
      order: doc.order,
    });
  }

  private toDocument(role: RoleEntity): Partial<RoleDoc> {
    return {
      _id: role.id,
      tenantId: role.tenantId,
      key: role.key,
      name: role.name,
      description: role.description,
      permissions: role.permissions,
      isSystem: role.isSystem,
      order: role.order,
    };
  }

  async findByTenant(tenantId: string): Promise<RoleEntity[]> {
    const docs = await this.model
      .find({ tenantId })
      .sort({ order: 1, createdAt: 1 })
      .lean<RoleDoc[]>()
      .exec();
    return docs.map((d) => this.toDomain(d));
  }

  async findByKey(tenantId: string, key: string): Promise<RoleEntity | null> {
    const doc = await this.model.findOne({ tenantId, key }).lean<RoleDoc>().exec();
    return doc ? this.toDomain(doc) : null;
  }

  async save(role: RoleEntity): Promise<RoleEntity> {
    const doc = this.toDocument(role);
    const saved = await this.model
      .findOneAndUpdate({ tenantId: role.tenantId, key: role.key }, doc, {
        upsert: true,
        setDefaultsOnInsert: true,
        new: true,
      })
      .lean<RoleDoc>()
      .exec();
    return this.toDomain(saved as RoleDoc);
  }

  async delete(tenantId: string, key: string): Promise<void> {
    await this.model.deleteOne({ tenantId, key }).exec();
  }
}
