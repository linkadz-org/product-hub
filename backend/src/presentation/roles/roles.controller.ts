import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import {
  RoleErrorCode,
  RoleUseCaseError,
  roleErrorBody,
} from '@application/roles/domain/role-error-codes';
import {
  CreateRoleUseCase,
  DeleteRoleUseCase,
  ListRolesUseCase,
  UpdateRoleUseCase,
} from '@application/roles/use-cases/role.use-cases';
import { CreateRoleDto, DeleteRoleDto, UpdateRoleDto } from '@application/roles/dtos/role.dtos';
import { RoleResponseDto } from '@application/roles/dtos/role.response.dto';

/**
 * All four routes carry `@Requires(Permission.SETTINGS_MANAGE)`, alongside
 * the other settings routes.
 */
@ApiTags('Roles')
@ApiBearerAuth('JWT-auth')
@Controller()
export class RolesController {
  constructor(
    private readonly listRoles: ListRolesUseCase,
    private readonly createRole: CreateRoleUseCase,
    private readonly updateRole: UpdateRoleUseCase,
    private readonly deleteRole: DeleteRoleUseCase,
  ) {}

  @Get()
  @Requires(Permission.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'List the tenant\'s roles (system + custom)' })
  async list(@AuthUser() auth: JwtPayload): Promise<RoleResponseDto[]> {
    return this.listRoles.execute({ tenantId: auth.tenantId });
  }

  @Post()
  @Requires(Permission.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Create a custom role' })
  async create(
    @AuthUser() auth: JwtPayload,
    @Body() dto: CreateRoleDto,
  ): Promise<RoleResponseDto> {
    try {
      return await this.createRole.execute({
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        actorName: auth.name,
        dto,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Patch(':key')
  @Requires(Permission.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Rename or re-permission a role (system roles can be edited, not deleted)' })
  async update(
    @AuthUser() auth: JwtPayload,
    @Param('key') key: string,
    @Body() dto: UpdateRoleDto,
  ): Promise<RoleResponseDto> {
    try {
      return await this.updateRole.execute({
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        actorName: auth.name,
        key,
        dto,
      });
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Delete(':key')
  @Requires(Permission.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Delete a custom role (system roles cannot be deleted)' })
  async remove(
    @AuthUser() auth: JwtPayload,
    @Param('key') key: string,
    @Body() dto: DeleteRoleDto,
  ): Promise<{ ok: true }> {
    try {
      await this.deleteRole.execute({
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        actorName: auth.name,
        key,
        dto,
      });
      return { ok: true };
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  /**
   * `ROLE_NOT_FOUND` here means "no role with this key in this tenant" — the
   * URL's own resource is missing, so 404 (unlike `UsersController`, where the
   * same code means a *referenced* role on a user body is bad, which is a 400
   * on that request). Every other code is a rejected write against a role
   * that does exist: `SYSTEM_LOCKED` / `IN_USE` / `LAST_ADMIN` / `KEY_TAKEN`
   * are conflicts with the role's or workspace's current state (409);
   * anything else is a plain validation failure (400). `roleErrorBody` puts
   * the stable `code` in the body so `AllExceptionsFilter` copies it onto the
   * response envelope.
   */
  private toHttpException(error: unknown): Error {
    if (!(error instanceof RoleUseCaseError)) throw error;
    // The thrown code, not one re-derived from the message: the escalation
    // and reach messages name the permissions involved, so they are not in
    // `roleErrorBody`'s fixed message table and would lose their code.
    const body = { ...roleErrorBody(error.message), code: error.code };
    switch (error.code) {
      case RoleErrorCode.NOT_FOUND:
        return new NotFoundException(body);
      case RoleErrorCode.SYSTEM_LOCKED:
      case RoleErrorCode.IN_USE:
      case RoleErrorCode.LAST_ADMIN:
      case RoleErrorCode.KEY_TAKEN:
        return new ConflictException(body);
      default:
        return new BadRequestException(body);
    }
  }
}
