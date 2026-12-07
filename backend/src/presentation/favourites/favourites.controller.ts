import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedOnly } from '@core/decorators';
import { JwtPayload } from '@core/interfaces';
import { EntityNotFoundException } from '@core/exceptions';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import {
  AddFavouriteUseCase,
  GetFavouritesUseCase,
  RemoveFavouriteUseCase,
} from '@application/favourites/use-cases';
import { AddFavouriteDto } from '@application/favourites/dtos/add-favourite.dto';
import { FavouriteResponseDto } from '@application/favourites/dtos/favourite.response.dto';
import { FavouriteMapper } from '@application/favourites/mappers/favourite.mapper';
import { FavouriteKind } from '@application/favourites/domain/favourite-kind.enum';

@ApiTags('Favourites')
@ApiBearerAuth('JWT-auth')
@Controller('favourites')
export class FavouritesController {
  constructor(
    private readonly getFavourites: GetFavouritesUseCase,
    private readonly addFavourite: AddFavouriteUseCase,
    private readonly removeFavourite: RemoveFavouriteUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open. Pinning snapshots the pinned
    // entity's title into the answer, so the route needs the caller's real
    // permissions even though the list itself is their own data.
    private readonly permissions: PermissionResolver,
  ) {}

  @Get()
  // Own data only — the caller's own favourites.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Your pinned entities (sidebar favourites)' })
  async list(@AuthUser() auth: JwtPayload): Promise<FavouriteResponseDto[]> {
    const result = await this.getFavourites.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return FavouriteMapper.toDtoArray(result.getValue());
  }

  // Stays `@AuthenticatedOnly()` — the favourites list is the caller's own.
  // What is *not* their own is the entity being pinned, whose title the
  // answer carries; that read is checked per kind inside the use-case, which
  // is the only place that knows whether the ref is a task, a bug, a doc or a
  // roadmap item.
  @Post()
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Pin an entity' })
  async add(
    @AuthUser() auth: JwtPayload,
    @Body() dto: AddFavouriteDto,
  ): Promise<FavouriteResponseDto[]> {
    const result = await this.addFavourite.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      kind: dto.kind,
      refId: dto.refId,
      roadmapId: dto.roadmapId,
      permissions: await this.permissions.permissionsFor(auth.tenantId, auth.userId),
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return FavouriteMapper.toDtoArray(result.getValue());
  }

  @Delete(':kind/:refId')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Unpin an entity' })
  async remove(
    @AuthUser() auth: JwtPayload,
    @Param('kind') kind: FavouriteKind,
    @Param('refId') refId: string,
  ): Promise<FavouriteResponseDto[]> {
    const result = await this.removeFavourite.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      kind,
      refId,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return FavouriteMapper.toDtoArray(result.getValue());
  }
}
