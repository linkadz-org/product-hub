import { RoleEntity } from '../domain/entities/role.entity';

export const ROLE_REPOSITORY = Symbol('ROLE_REPOSITORY');

export interface IRoleRepository {
  findByTenant(tenantId: string): Promise<RoleEntity[]>;
  findByKey(tenantId: string, key: string): Promise<RoleEntity | null>;
  save(role: RoleEntity): Promise<RoleEntity>;
  delete(tenantId: string, key: string): Promise<void>;
}
