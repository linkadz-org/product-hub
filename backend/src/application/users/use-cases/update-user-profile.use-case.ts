import { Inject, Injectable } from '@nestjs/common';
import { IUsecaseExecute, Permission } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { UserEntity } from '../domain/entities/user.entity';
import { UpdateUserProfileDto } from '../dtos/update-user-profile.dto';
import { IUserRepository } from '../repositories/user.repository';

export interface UpdateUserProfileRequest {
  /** Whose profile. */
  id: string;
  tenantId: string;
  /** Who is editing it — themselves, or somebody who manages people. */
  actorUserId: string;
  dto: UpdateUserProfileDto;
}

export const PROFILE_NOT_YOURS =
  'You can only edit your own profile. Editing somebody else’s needs the "user.manage" permission.';

/**
 * Edit the areas and note on a person's profile.
 *
 * One rule, held here so the web app and MCP can't drift apart: your own
 * profile is always yours to edit; anybody else's needs `user.manage`. There
 * is no reach check (see `assertPersonWithinReach`) because nothing here
 * changes what the person may access.
 */
@Injectable()
export class UpdateUserProfileUseCase
  implements IUsecaseExecute<UpdateUserProfileRequest, Result<UserEntity>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    private readonly permissions: PermissionResolver,
  ) {}

  async execute({
    id,
    tenantId,
    actorUserId,
    dto,
  }: UpdateUserProfileRequest): Promise<Result<UserEntity>> {
    if (
      id !== actorUserId &&
      !(await this.permissions.can(tenantId, actorUserId, Permission.USER_MANAGE))
    ) {
      return Result.fail(PROFILE_NOT_YOURS);
    }

    const user = await this.users.findById(id);
    if (!user || user.tenantId !== tenantId) return Result.fail('User not found');

    user.updateProfile(dto);
    await this.users.update(user);
    return Result.ok(user);
  }
}
