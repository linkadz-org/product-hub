import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PasswordService } from '@module-shared/services/password.service';
import { IRoleRepository, ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { ROLE_NOT_FOUND } from '@application/roles/domain/role-error-codes';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { assertNoEscalation } from '@application/roles/use-cases/role.use-cases';
import { CreateUserDto } from '../dtos/create-user.dto';
import { UserEntity } from '../domain/entities/user.entity';
import { IUserRepository } from '../repositories/user.repository';

export interface CreateUserRequest {
  tenantId: string;
  dto: CreateUserDto;
  /** Who is adding the person: the new account may hold nothing they don't. */
  actorUserId: string;
}

@Injectable()
export class CreateUserUseCase
  implements IUsecaseExecute<CreateUserRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    private readonly password: PasswordService,
    @Inject(ROLE_REPOSITORY) private readonly roles: IRoleRepository,
    private readonly resolver: PermissionResolver,
  ) {}

  async execute({ tenantId, dto, actorUserId }: CreateUserRequest): Promise<Result<UserEntity>> {
    const email = dto.email.trim().toLowerCase();
    if (await this.users.existsByEmail(email)) {
      return Result.fail('A user with this email already exists');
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

    // Role keys are tenant-scoped data, not a fixed enum — the DTO can only
    // check the key's shape, so existence is checked here, scoped to the
    // caller's tenant, on the role the account will *actually* hold (the
    // entity's own default when none was given), before anything is saved.
    //
    // Adding a person is granting them their role, so it obeys the grant rule
    // `UpdateUserUseCase` applies to moving one: a `user.manage` holder who
    // isn't an admin used to create an admin account with a password of their
    // choosing and sign straight in as it. Throws `RoleUseCaseError`.
    const role = await this.roles.findByKey(tenantId, user.role);
    if (!role) return Result.fail(ROLE_NOT_FOUND);
    await assertNoEscalation(tenantId, actorUserId, role.permissions, this.resolver);

    await this.users.save(user);
    return Result.ok(user);
  }
}
