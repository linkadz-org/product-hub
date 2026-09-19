import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PasswordService } from '@module-shared/services/password.service';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { ROLE_NOT_FOUND } from '@application/roles/domain/role-error-codes';
import { CreateUserDto } from '../dtos/create-user.dto';
import { UserEntity } from '../domain/entities/user.entity';
import { IUserRepository } from '../repositories/user.repository';

export interface CreateUserRequest {
  tenantId: string;
  dto: CreateUserDto;
}

@Injectable()
export class CreateUserUseCase
  implements IUsecaseExecute<CreateUserRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    private readonly password: PasswordService,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
  ) {}

  async execute({ tenantId, dto }: CreateUserRequest): Promise<Result<UserEntity>> {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.existsByEmail(email)) {
      return Result.fail('A user with this email already exists');
    }

    // Role keys are tenant-scoped data now, not a fixed five-value enum — the
    // DTO can only check the key's shape, so existence is checked here,
    // scoped to the caller's tenant (never trust a tenantId from the body).
    if (dto.role !== undefined) {
      const role = await this.roles.findByKey(tenantId, dto.role);
      if (!role) return Result.fail(ROLE_NOT_FOUND);
    }

    const passwordHash = await this.password.hash(dto.password);
    const created = UserEntity.create({
      tenantId,
      email,
      name: dto.name,
      passwordHash,
      role: dto.role,
    });
    if (created.isFailure) return Result.fail(created.error as string);

    const user = created.getValue();
    await this.users.save(user);
    return Result.ok(user);
  }
}
