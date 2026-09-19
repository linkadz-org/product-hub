import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { ROLE_NOT_FOUND } from '@application/roles/domain/role-error-codes';
import { UpdateUserDto } from '../dtos/update-user.dto';
import { UserEntity } from '../domain/entities/user.entity';
import { IUserRepository } from '../repositories/user.repository';

export interface UpdateUserRequest {
  id: string;
  tenantId: string;
  dto: UpdateUserDto;
}

@Injectable()
export class UpdateUserUseCase
  implements IUsecaseExecute<UpdateUserRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
  ) {}

  async execute({
    id,
    tenantId,
    dto,
  }: UpdateUserRequest): Promise<Result<UserEntity>> {
    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) {
      return Result.fail('User not found');
    }

    if (dto.name !== undefined) user.updateName(dto.name);

    // Role keys are tenant-scoped data now, not a fixed five-value enum — the
    // DTO can only check the key's shape, so existence is checked here,
    // scoped to the caller's tenant (never trust a tenantId from the body).
    if (dto.role !== undefined) {
      const role = await this.roles.findByKey(tenantId, dto.role);
      if (!role) return Result.fail(ROLE_NOT_FOUND);
      user.updateRole(dto.role);
    }

    await this.users.update(user);

    // A reassigned role must apply before the 30s permission cache TTL, not
    // wait it out.
    if (dto.role !== undefined) {
      this.resolver.invalidateUser(tenantId, id);
    }

    return Result.ok(user);
  }
}
