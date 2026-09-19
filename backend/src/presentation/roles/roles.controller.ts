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
import { AuthUser, Roles } from '@core/decorators';
import { JwtPayload, Role } from '@core/interfaces';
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
 * All four routes carry `@Roles(Role.ADMIN)` for now. Task 10 converts them
 * to `@Requires(Permission.SETTINGS_MANAGE)` alongside the other settings
 * routes, once `@Requires` exists (Task 8) — deliberately not done here so
 * the migration stays uniform across every settings route at once.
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
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'List the tenant\'s roles (system + custom)' })
  async list(@AuthUser() auth: JwtPayload): Promise<RoleResponseDto[]> {
    return this.listRoles.execute({ tenantId: auth.tenantId });
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Create a custom role' })
  async create(
    @AuthUser() auth: JwtPayload,
    @Body() dto: CreateRoleDto,
  ): Promise<RoleResponseDto> {
    try {
      return await this.createRole.execute({ tenantId: auth.tenantId, dto });
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Patch(':key')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Rename or re-permission a role (system roles can be edited, not deleted)' })
  async update(
    @AuthUser() auth: JwtPayload,
    @Param('key') key: string,
    @Body() dto: UpdateRoleDto,
  ): Promise<RoleResponseDto> {
    try {
      return await this.updateRole.execute({ tenantId: auth.tenantId, key, dto });
    } catch (error) {
      throw this.toHttpException(error);
    }
  }

  @Delete(':key')
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Delete a custom role (system roles cannot be deleted)' })
  async remove(
    @AuthUser() auth: JwtPayload,
    @Param('key') key: string,
    @Body() dto: DeleteRoleDto,
  ): Promise<{ ok: true }> {
    try {
      await this.deleteRole.execute({ tenantId: auth.tenantId, key, dto });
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
    const body = roleErrorBody(error.message);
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
