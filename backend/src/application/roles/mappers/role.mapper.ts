import { RoleEntity } from '../domain/entities/role.entity';
import { RoleResponseDto } from '../dtos/role.response.dto';

export class RoleMapper {
  /**
   * `userCount` cannot be derived from the entity — it is a fact about the
   * user collection, which only `IPermissionUserPort.countByRoleKey` can
   * answer. Required, with no default, for the same reason
   * `TeamMapper.toResponseDto`'s `refPrefixLocked` is: a defaulted `0` would
   * silently lie about a role that is actually in use.
   */
  static toResponseDto(role: RoleEntity, userCount: number): RoleResponseDto {
    return {
      id: role.id ?? role.key,
      key: role.key,
      name: role.name,
      description: role.description,
      permissions: role.permissions,
      isSystem: role.isSystem,
      order: role.order,
      userCount,
      // Deletability is about *deleting*, not *editing* — a system role can
      // still be edited (subject to the last-admin invariant), it just can
      // never be deleted, whether or not anyone currently holds it.
      isDeletable: !role.isSystem,
    };
  }

  /** `counts[i]` pairs with `roles[i]`. */
  static toResponseDtoArray(roles: RoleEntity[], counts: number[]): RoleResponseDto[] {
    return roles.map((r, i) => this.toResponseDto(r, counts[i] ?? 0));
  }
}
