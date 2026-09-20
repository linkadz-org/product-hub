import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedOnly } from '@core/decorators';
import { JwtPayload } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { GlobalSearchUseCase } from '@application/search/use-cases';
import { SearchQueryDto } from '@application/search/dtos/search-query.dto';

@ApiTags('Search')
@ApiBearerAuth('JWT-auth')
@Controller('search')
export class SearchController {
  constructor(
    private readonly globalSearch: GlobalSearchUseCase,
    // Required, never `@Optional()`: this set is the *only* thing deciding
    // which result groups come back from an otherwise ungated fan-out, so an
    // optional dependency here would be fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  @Get()
  // Route-level, this is a signed-in-only fan-out across all types — one
  // route cannot carry one `@Requires` for six object types. The real gate is
  // per-type read filtering inside the use-case: the caller's resolved
  // permission set decides which repositories are asked at all, each type
  // against the permission the endpoint that owns it declares (docs →
  // `doc.read`, projects → `project.read`, reports and test cases →
  // `report.read`, roadmap items → `roadmap.read`, issues → `issue.read.task`
  // / `issue.read.bug`, per kind).
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Tìm kiếm toàn workspace' })
  async search(@AuthUser() auth: JwtPayload, @Query() query: SearchQueryDto) {
    return this.globalSearch.execute({
      tenantId: auth.tenantId,
      q: query.q,
      types: query.types,
      limit: query.limit,
      // Resolved from the database per request — the JWT's role string is up
      // to 7 days stale.
      permissions: await this.permissions.permissionsFor(auth.tenantId, auth.userId),
    });
  }
}
