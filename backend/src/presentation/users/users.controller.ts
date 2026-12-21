import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedOnly, AuthUser, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { EntityNotFoundException } from '@core/exceptions';
import { IServiceListResponse, ServiceResponse } from '@core/helpers';
import {
  ROLE_NOT_FOUND,
  RoleUseCaseError,
  ROLE_LAST_ADMIN_ON_UPDATE,
  ROLE_LAST_ADMIN_ON_DELETE,
  roleErrorBody,
} from '@application/roles/domain/role-error-codes';
import {
  CreateUserUseCase,
  GetUsersUseCase,
  GetUserUseCase,
  UpdateUserUseCase,
  UpdateMyAvatarUseCase,
  UpdateUserProfileUseCase,
  PROFILE_NOT_YOURS,
  DeleteUserUseCase,
  ChangePasswordUseCase,
  ResetUserPasswordUseCase,
  SetUserActiveUseCase,
  GetPersonalStatusesUseCase,
  ReplacePersonalStatusesUseCase,
} from '@application/users/use-cases';
import { CreateUserDto } from '@application/users/dtos/create-user.dto';
import { UpdateUserDto } from '@application/users/dtos/update-user.dto';
import { QueryUserDto } from '@application/users/dtos/query-user.dto';
import { ChangePasswordDto } from '@application/users/dtos/change-password.dto';
import { SetUserActiveDto } from '@application/users/dtos/set-user-active.dto';
import { ResetPasswordDto } from '@application/users/dtos/reset-password.dto';
import { UpdateAvatarDto } from '@application/users/dtos/update-avatar.dto';
import { UpdateUserProfileDto } from '@application/users/dtos/update-user-profile.dto';
import { ReplacePersonalStatusesDto } from '@application/users/dtos/personal-statuses.dto';
import { UserResponseDto } from '@application/users/dtos/user.response.dto';
import { TaskStatusConfig } from '@application/tasks/domain/enums/task.enums';
import { UserMapper } from '@application/users/mappers';

@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller()
export class UsersController {
  constructor(
    private readonly createUser: CreateUserUseCase,
    private readonly getUsers: GetUsersUseCase,
    private readonly getUser: GetUserUseCase,
    private readonly updateUser: UpdateUserUseCase,
    private readonly updateMyAvatar: UpdateMyAvatarUseCase,
    private readonly updateUserProfile: UpdateUserProfileUseCase,
    private readonly deleteUser: DeleteUserUseCase,
    private readonly changePassword: ChangePasswordUseCase,
    private readonly resetUserPassword: ResetUserPasswordUseCase,
    private readonly setUserActive: SetUserActiveUseCase,
    private readonly getPersonalStatuses: GetPersonalStatusesUseCase,
    private readonly replacePersonalStatuses: ReplacePersonalStatusesUseCase,
  ) {}

  // Self-service — declared before ':id' routes. Any authenticated user.
  @Put('me/password')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Change your own password' })
  async changeOwnPassword(
    @AuthUser() auth: JwtPayload,
    @Body() dto: ChangePasswordDto,
  ): Promise<{ ok: true }> {
    const result = await this.changePassword.execute({ userId: auth.userId, dto });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return { ok: true };
  }

  // Self-service avatar. The image is compressed + uploaded to cloud storage on
  // the client first (`/uploads`); this only stores the resulting URL. Reads the
  // owner from the token, so a user can only change their own.
  @Put('me/avatar')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Set or remove your avatar' })
  async putMyAvatar(
    @AuthUser() auth: JwtPayload,
    @Body() dto: UpdateAvatarDto,
  ): Promise<UserResponseDto> {
    const result = await this.updateMyAvatar.execute({
      userId: auth.userId,
      avatarUrl: dto.avatarUrl,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return UserMapper.toResponseDto(result.getValue());
  }

  // Self-service profile: the areas you cover and a note on your strengths.
  @Put('me/profile')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Edit the areas and note on your own profile' })
  putMyProfile(
    @AuthUser() auth: JwtPayload,
    @Body() dto: UpdateUserProfileDto,
  ): Promise<UserResponseDto> {
    return this.saveProfile(auth, auth.userId, dto);
  }

  // Personal-board columns are private to each user. Both routes read the owner
  // from the token, so no one can see or edit another person's board.
  @Get('me/personal-statuses')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Get your private personal-board columns' })
  async getMyPersonalStatuses(
    @AuthUser() auth: JwtPayload,
  ): Promise<TaskStatusConfig[]> {
    const result = await this.getPersonalStatuses.execute({ userId: auth.userId });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return result.getValue();
  }

  @Put('me/personal-statuses')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Add / rename / recolour / reorder / remove your personal-board columns' })
  async putMyPersonalStatuses(
    @AuthUser() auth: JwtPayload,
    @Body() dto: ReplacePersonalStatusesDto,
  ): Promise<TaskStatusConfig[]> {
    const result = await this.replacePersonalStatuses.execute({ userId: auth.userId, dto });
    if (result.isFailure) throw new BadRequestException(result.error as string);
    return result.getValue();
  }

  @Get()
  // Read-only people list — any member needs it to @-mention teammates and see
  // assignee names. Writes (create/update/delete) stay admin-only below.
  @Requires(Permission.USER_READ)
  @ApiOperation({ summary: 'List users in your tenant' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: QueryUserDto,
  ): Promise<IServiceListResponse<UserResponseDto>> {
    const result = await this.getUsers.execute({ tenantId: auth.tenantId, query });
    const { data, total, page, limit } = result.getValue();
    return ServiceResponse.paginate(
      UserMapper.toResponseDtoArray(data),
      total,
      page,
      limit,
    );
  }

  @Post()
  @Requires(Permission.USER_MANAGE)
  @ApiOperation({ summary: 'Create a user in your tenant' })
  async create(
    @AuthUser() auth: JwtPayload,
    @Body() dto: CreateUserDto,
  ): Promise<UserResponseDto> {
    const result = await this.refuseOutOfReach(() =>
      this.createUser.execute({ tenantId: auth.tenantId, dto, actorUserId: auth.userId }),
    );
    if (result.isFailure) {
      const msg = result.error as string;
      // A rejected role key is a 400 on the offending field — the user itself
      // isn't missing, its referenced role is. `roleErrorBody` adds a
      // machine-readable `code` so the settings form can translate it instead
      // of showing the English message, the same path `teamErrorBody` uses.
      if (msg === ROLE_NOT_FOUND) throw new BadRequestException(roleErrorBody(msg));
      throw new EntityNotFoundException(msg);
    }
    return UserMapper.toResponseDto(result.getValue());
  }

  @Get(':id')
  @Requires(Permission.USER_READ_DETAIL)
  @ApiOperation({ summary: 'Get a user by id' })
  async findOne(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
  ): Promise<UserResponseDto> {
    const result = await this.getUser.execute({ id, tenantId: auth.tenantId });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return UserMapper.toResponseDto(result.getValue());
  }

  @Patch(':id')
  @Requires(Permission.USER_MANAGE)
  @ApiOperation({ summary: 'Update a user (name / role)' })
  async update(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ): Promise<UserResponseDto> {
    const result = await this.refuseOutOfReach(() =>
      this.updateUser.execute({
        id,
        tenantId: auth.tenantId,
        dto,
        // A role change is recorded as access history; the row needs a person.
        actor: { id: auth.userId, name: auth.name },
      }),
    );
    if (result.isFailure) {
      const msg = result.error as string;
      // Only a missing user is a 404. A rejected role key, or a role change
      // that would leave the workspace with no one holding `settings.manage`
      // (R10 — see `UpdateUserUseCase`), is a 400 — see the matching comment
      // in `create` above.
      if (msg === ROLE_NOT_FOUND || msg === ROLE_LAST_ADMIN_ON_UPDATE) {
        throw new BadRequestException(roleErrorBody(msg));
      }
      throw new EntityNotFoundException(msg);
    }
    return UserMapper.toResponseDto(result.getValue());
  }

  // Admin-only reset. A distinct path from `@Patch(':id')` so it never collides
  // with a name/role update. No email infra exists, so the new password is set
  // directly and the admin relays it to the user out-of-band.
  @Patch(':id/password')
  @Requires(Permission.USER_MANAGE)
  @ApiOperation({ summary: "Reset another user's password" })
  async resetPassword(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
  ): Promise<{ ok: true }> {
    const result = await this.refuseOutOfReach(() =>
      this.resetUserPassword.execute({ id, tenantId: auth.tenantId, dto, actorUserId: auth.userId }),
    );
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return { ok: true };
  }

  /**
   * Suspend or reactivate. A distinct path from `@Patch(':id')` so it can
   * never be reached by a name/role update, and so the refusals it has of its
   * own ("not the last admin", "not yourself") read as their own route.
   *
   * Prefer this to `DELETE` for offboarding: a delete is permanent and leaves
   * everything the person authored pointing at a user who no longer exists.
   */
  @Patch(':id/active')
  @Requires(Permission.USER_MANAGE)
  @ApiOperation({ summary: 'Suspend or reactivate a user' })
  async setActive(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SetUserActiveDto,
  ): Promise<UserResponseDto> {
    const result = await this.refuseOutOfReach(() =>
      this.setUserActive.execute({
        id,
        tenantId: auth.tenantId,
        active: dto.active,
        actingUserId: auth.userId,
        actor: { id: auth.userId, name: auth.name },
      }),
    );
    if (result.isFailure) {
      const msg = result.error as string;
      if (msg === 'User not found') throw new EntityNotFoundException(msg);
      // A lockout or a self-suspension is a refusal, not a missing user.
      throw new BadRequestException(msg);
    }
    return UserMapper.toResponseDto(result.getValue());
  }

  // Its own path, like `:id/active`: describing what somebody is good at is not
  // a name/role change and grants nothing.
  @Patch(':id/profile')
  @Requires(Permission.USER_MANAGE)
  @ApiOperation({ summary: "Edit the areas and note on another user's profile" })
  updateProfile(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateUserProfileDto,
  ): Promise<UserResponseDto> {
    return this.saveProfile(auth, id, dto);
  }

  @Delete(':id')
  @Requires(Permission.USER_MANAGE)
  @ApiOperation({ summary: 'Delete a user' })
  async remove(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    const result = await this.refuseOutOfReach(() =>
      this.deleteUser.execute({ id, tenantId: auth.tenantId, actingUserId: auth.userId }),
    );
    if (result.isFailure) {
      const msg = result.error as string;
      // Same R10 case as `update` above, on the delete path: removing this
      // user would leave no one holding `settings.manage`.
      if (msg === ROLE_LAST_ADMIN_ON_DELETE) {
        throw new BadRequestException(roleErrorBody(msg));
      }
      throw new EntityNotFoundException(msg);
    }
    return { ok: true };
  }

  private async saveProfile(
    auth: JwtPayload,
    id: string,
    dto: UpdateUserProfileDto,
  ): Promise<UserResponseDto> {
    const result = await this.updateUserProfile.execute({
      id,
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      dto,
    });
    if (result.isFailure) {
      const msg = result.error as string;
      if (msg === PROFILE_NOT_YOURS) throw new ForbiddenException(msg);
      throw new EntityNotFoundException(msg);
    }
    return UserMapper.toResponseDto(result.getValue());
  }

  /**
   * Every write here can be refused by the reach rule — granting a role you
   * couldn't, or acting on someone whose role out-ranks yours (see
   * `assertPersonWithinReach`). That is a 400 with its code, never a 500.
   */
  private async refuseOutOfReach<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof RoleUseCaseError) {
        throw new BadRequestException({ message: error.message, code: error.code });
      }
      throw error;
    }
  }
}
