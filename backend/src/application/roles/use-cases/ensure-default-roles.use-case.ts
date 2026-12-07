import { Inject, Injectable } from '@nestjs/common';
import { RoleEntity } from '../domain/entities/role.entity';
import { DEFAULT_ROLES } from '../domain/default-roles';
import { IRoleRepository, ROLE_REPOSITORY } from '../repositories/role.repository';

/**
 * Guarantees a workspace has its five default roles (admin · product · tester ·
 * developer · guest). Called on registration and by the platform console's
 * tenant-create path — the same two call sites as `EnsureDefaultTeamsUseCase`.
 *
 * Find-or-create per key, and **never** updates a role that already exists: an
 * admin may have tightened `guest`'s permissions, and re-running this seeding
 * (e.g. from the backfill script, or a second registration retry) must not
 * silently undo that edit.
 */
@Injectable()
export class EnsureDefaultRolesUseCase {
  constructor(@Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository) {}

  async execute(tenantId: string): Promise<void> {
    for (const def of DEFAULT_ROLES) {
      const existing = await this.roles.findByKey(tenantId, def.key);
      if (existing) continue;

      const role = RoleEntity.create({
        tenantId,
        key: def.key,
        name: def.name,
        description: def.description,
        permissions: def.permissions,
        isSystem: true,
        order: def.order,
      });
      await this.roles.save(role);
    }
  }
}
