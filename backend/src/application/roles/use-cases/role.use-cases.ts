import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { IPermissionUserPort, PERMISSION_USER_PORT } from '@core/presentation/permission-user.port';
import {
  ROLE_ERRORS,
  ROLE_NOT_FOUND,
  RoleUseCaseError,
  toRoleUseCaseError,
} from '../domain/role-error-codes';
import { RoleEntity } from '../domain/entities/role.entity';
import { IRoleRepository, ROLE_REPOSITORY } from '../repositories/role.repository';
import { CreateRoleDto, DeleteRoleDto, UpdateRoleDto } from '../dtos/role.dtos';
import { RoleResponseDto } from '../dtos/role.response.dto';
import { RoleMapper } from '../mappers/role.mapper';

/**
 * True once at least one role that holds `settings.manage` also has at least
 * one user on it. Computed by loading every role in the tenant — the caller
 * has already applied whatever pending change it is checking, in memory, to
 * the entity in that same array — and summing `countByRoleKey` over just the
 * roles that currently hold the permission.
 *
 * Deliberately not "is the `admin` role intact": a tenant may have moved
 * `settings.manage` onto a custom role entirely, so the only correct check is
 * over every role's actual permission set, not a hardcoded key.
 */
async function hasSurvivingAdmin(
  tenantId: string,
  roles: RoleEntity[],
  users: IPermissionUserPort,
): Promise<boolean> {
  const holders = roles.filter((r) => r.has(Permission.SETTINGS_MANAGE));
  if (holders.length === 0) return false;
  const counts = await Promise.all(holders.map((r) => users.countByRoleKey(tenantId, r.key)));
  return counts.some((c) => c > 0);
}

@Injectable()
export class ListRolesUseCase
  implements IUsecaseExecute<{ tenantId: string }, RoleResponseDto[]>
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
  ) {}

  async execute({ tenantId }: { tenantId: string }): Promise<RoleResponseDto[]> {
    const roles = await this.roles.findByTenant(tenantId);
    const counts = await Promise.all(roles.map((r) => this.users.countByRoleKey(tenantId, r.key)));
    return RoleMapper.toResponseDtoArray(roles, counts);
  }
}

@Injectable()
export class CreateRoleUseCase
  implements IUsecaseExecute<{ tenantId: string; dto: CreateRoleDto }, RoleResponseDto>
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
  ) {}

  async execute({
    tenantId,
    dto,
  }: {
    tenantId: string;
    dto: CreateRoleDto;
  }): Promise<RoleResponseDto> {
    const existing = await this.roles.findByTenant(tenantId);
    if (existing.some((r) => r.key === dto.key)) {
      throw new RoleUseCaseError(ROLE_ERRORS.KEY_TAKEN);
    }

    let role: RoleEntity;
    try {
      role = RoleEntity.create({
        tenantId,
        key: dto.key,
        name: dto.name,
        description: dto.description ?? '',
        permissions: dto.permissions ?? [],
        isSystem: false,
        order: existing.length,
      });
    } catch (error) {
      throw toRoleUseCaseError(error);
    }

    await this.roles.save(role);
    this.resolver.invalidateTenant(tenantId);
    return RoleMapper.toResponseDto(role, 0);
  }
}

@Injectable()
export class UpdateRoleUseCase
  implements
    IUsecaseExecute<{ tenantId: string; key: string; dto: UpdateRoleDto }, RoleResponseDto>
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
    private readonly resolver: PermissionResolver,
  ) {}

  async execute({
    tenantId,
    key,
    dto,
  }: {
    tenantId: string;
    key: string;
    dto: UpdateRoleDto;
  }): Promise<RoleResponseDto> {
    const roles = await this.roles.findByTenant(tenantId);
    const role = roles.find((r) => r.key === key);
    if (!role) throw new RoleUseCaseError(ROLE_ERRORS.NOT_FOUND, ROLE_NOT_FOUND);

    // Applied in memory to the loaded entity — `roles` (and so `role`) now
    // reflects the pending change, which is exactly what the invariant below
    // needs to check *before* anything is persisted.
    try {
      if (dto.name !== undefined || dto.description !== undefined) {
        role.rename(dto.name ?? role.name, dto.description ?? role.description);
      }
      if (dto.permissions !== undefined) {
        role.setPermissions(dto.permissions);
      }
    } catch (error) {
      throw toRoleUseCaseError(error);
    }

    if (!(await hasSurvivingAdmin(tenantId, roles, this.users))) {
      throw new RoleUseCaseError(ROLE_ERRORS.LAST_ADMIN);
    }

    await this.roles.save(role);
    this.resolver.invalidateTenant(tenantId);

    const userCount = await this.users.countByRoleKey(tenantId, role.key);
    return RoleMapper.toResponseDto(role, userCount);
  }
}

@Injectable()
export class DeleteRoleUseCase
  implements IUsecaseExecute<{ tenantId: string; key: string; dto?: DeleteRoleDto }, void>
{
  constructor(
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    @Inject(PERMISSION_USER_PORT) private readonly users: IPermissionUserPort,
    private readonly resolver: PermissionResolver,
  ) {}

  async execute({
    tenantId,
    key,
    dto,
  }: {
    tenantId: string;
    key: string;
    dto?: DeleteRoleDto;
  }): Promise<void> {
    const role = await this.roles.findByKey(tenantId, key);
    if (!role) throw new RoleUseCaseError(ROLE_ERRORS.NOT_FOUND, ROLE_NOT_FOUND);
    if (role.isSystem) throw new RoleUseCaseError(ROLE_ERRORS.SYSTEM_LOCKED);

    const holderCount = await this.users.countByRoleKey(tenantId, key);
    if (holderCount > 0) {
      const replacementKey = dto?.replacementRoleKey;
      if (!replacementKey) throw new RoleUseCaseError(ROLE_ERRORS.IN_USE);

      const replacement = await this.roles.findByKey(tenantId, replacementKey);
      if (!replacement) throw new RoleUseCaseError(ROLE_ERRORS.REPLACEMENT_NOT_FOUND);

      await this.users.reassignRole(tenantId, key, replacementKey);
    }

    await this.roles.delete(tenantId, key);
    this.resolver.invalidateTenant(tenantId);
  }
}
