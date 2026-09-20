import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedOnly, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException, ForbiddenDomainException, ValidationException } from '@core/exceptions';
import {
  CreateSavedViewUseCase,
  ListSavedViewsUseCase,
  UpdateSavedViewUseCase,
  DeleteSavedViewUseCase,
  ReorderSavedViewsUseCase,
  SAVED_VIEW_SHARE_FORBIDDEN,
  SAVED_VIEW_SHARE_FORBIDDEN_CODE,
} from '@application/saved-views/use-cases/saved-view.use-cases';
import {
  CreateSavedViewDto,
  UpdateSavedViewDto,
  ReorderSavedViewsDto,
} from '@application/saved-views/dtos/saved-view.dtos';
import { SavedViewResponseDto } from '@application/saved-views/dtos/saved-view.response.dto';
import { SavedViewMapper } from '@application/saved-views/mappers/saved-view.mapper';
import { SavedViewQuery } from '@application/saved-views/domain/saved-view.types';

const SAVED_VIEW_FORBIDDEN = 'Forbidden';
const SAVED_VIEW_NOT_FOUND = 'Saved view not found';

@ApiTags('Saved views')
@ApiBearerAuth('JWT-auth')
@Controller('saved-views')
export class SavedViewsController {
  constructor(
    private readonly createSavedView: CreateSavedViewUseCase,
    private readonly listSavedViews: ListSavedViewsUseCase,
    private readonly updateSavedView: UpdateSavedViewUseCase,
    private readonly deleteSavedView: DeleteSavedViewUseCase,
    private readonly reorderSavedViews: ReorderSavedViewsUseCase,
    // Required, never `@Optional()`: `canMutateSavedView` is the only thing
    // standing between a request and another user's view, and an absent
    // resolver would leave it with no permission set to consult.
    private readonly permissions: PermissionResolver,
  ) {}

  /** The actor every saved-view use-case takes: the caller's id plus what the
   *  **database** says they may do right now (the JWT's role string is 7 days
   *  stale and is never consulted). */
  private async actorFor(auth: JwtPayload) {
    return {
      id: auth.userId,
      permissions: await this.permissions.permissionsFor(auth.tenantId, auth.userId),
    };
  }

  @Get()
  // A user's own views plus shared ones — owner checks are already enforced
  // inside the use-case, so this only needs a signed-in caller.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'List saved views visible to me (mine + shared)' })
  async list(@AuthUser() auth: JwtPayload): Promise<SavedViewResponseDto[]> {
    const result = await this.listSavedViews.execute({
      tenantId: auth.tenantId,
      actor: await this.actorFor(auth),
    });
    return SavedViewMapper.toDtoArray(result.getValue());
  }

  @Post()
  // `savedview.write` admits the route; `shared: true` additionally needs
  // `savedview.share`, checked in the use-case so both routes and any future
  // caller are held to it. It can't be a second `@Requires`: the permission
  // is only required when the body actually asks to share.
  @Requires(Permission.SAVEDVIEW_WRITE)
  @ApiOperation({ summary: 'Create a saved view (owned by me; shared needs savedview.share)' })
  async create(
    @AuthUser() auth: JwtPayload,
    @Body() dto: CreateSavedViewDto,
  ): Promise<SavedViewResponseDto> {
    const result = await this.createSavedView.execute({
      tenantId: auth.tenantId,
      actor: await this.actorFor(auth),
      dto: {
        name: dto.name,
        icon: dto.icon,
        shared: dto.shared,
        // Which board the view reopens on. Left undefined by an older client,
        // which the entity resolves to the schema default (`issues`) — the
        // board every saved view meant before team boards could save one.
        scope: dto.scope,
        query: dto.query as unknown as SavedViewQuery,
      },
    });
    // Failures here are the 50-per-user cap, a domain validation (name too
    // long) — 400 for both — or the `savedview.share` refusal, which is a 403
    // like any other permission denial.
    if (result.isFailure) throw this.toHttpError(result.error as string);
    return SavedViewMapper.toDto(result.getValue());
  }

  @Patch(':id')
  @Requires(Permission.SAVEDVIEW_WRITE)
  @ApiOperation({
    summary:
      'Rename / reshare / update the query of a saved view (owner, or savedview.manage; '
      + 'sharing needs savedview.share)',
  })
  async update(
    @AuthUser() auth: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSavedViewDto,
  ): Promise<SavedViewResponseDto> {
    const result = await this.updateSavedView.execute({
      tenantId: auth.tenantId,
      id,
      actor: await this.actorFor(auth),
      dto: {
        name: dto.name,
        shared: dto.shared,
        query: dto.query as unknown as SavedViewQuery | undefined,
      },
    });
    if (result.isFailure) throw this.toHttpError(result.error as string);
    return SavedViewMapper.toDto(result.getValue());
  }

  @Delete(':id')
  @Requires(Permission.SAVEDVIEW_WRITE)
  @ApiOperation({ summary: 'Delete a saved view (owner, or savedview.manage)' })
  async remove(@AuthUser() auth: JwtPayload, @Param('id') id: string): Promise<{ ok: true }> {
    const result = await this.deleteSavedView.execute({
      tenantId: auth.tenantId,
      id,
      actor: await this.actorFor(auth),
    });
    if (result.isFailure) throw this.toHttpError(result.error as string);
    return { ok: true };
  }

  @Put('reorder')
  @Requires(Permission.SAVEDVIEW_WRITE)
  @ApiOperation({ summary: 'Reorder my own saved views (ids not mine are ignored)' })
  async reorder(
    @AuthUser() auth: JwtPayload,
    @Body() dto: ReorderSavedViewsDto,
  ): Promise<SavedViewResponseDto[]> {
    const result = await this.reorderSavedViews.execute({
      tenantId: auth.tenantId,
      actor: await this.actorFor(auth),
      ids: dto.ids,
    });
    return SavedViewMapper.toDtoArray(result.getValue());
  }

  /** `Forbidden` → 403 (an ownership rule was violated by someone who can see
   *  the record); `Saved view not found` → 404 (no such id in this tenant, or
   *  it belongs to a different tenant — the repository is tenant-scoped so a
   *  cross-tenant id looks identical to a missing one, deliberately not
   *  distinguished from it to avoid confirming another tenant's ids exist).
   *  `SAVED_VIEW_SHARE_FORBIDDEN` → 403 carrying a stable `code`, because
   *  this is the one refusal the Saved Views UI has to word for itself (grey
   *  out the Share toggle rather than show a raw string); `AllExceptionsFilter`
   *  copies `code` off the body onto the response envelope.
   *  Anything else is a domain validation (e.g. renamed name too long) → 400. */
  private toHttpError(message: string): Error {
    if (message === SAVED_VIEW_SHARE_FORBIDDEN) {
      return new ForbiddenException({ message, code: SAVED_VIEW_SHARE_FORBIDDEN_CODE });
    }
    if (message === SAVED_VIEW_FORBIDDEN) return new ForbiddenDomainException(message);
    if (message === SAVED_VIEW_NOT_FOUND) return new EntityNotFoundException(message);
    return new ValidationException(message);
  }
}
