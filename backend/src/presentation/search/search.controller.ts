import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedOnly } from '@core/decorators';
import { JwtPayload } from '@core/interfaces';
import { GlobalSearchUseCase } from '@application/search/use-cases';
import { SearchQueryDto } from '@application/search/dtos/search-query.dto';

@ApiTags('Search')
@ApiBearerAuth('JWT-auth')
@Controller('search')
export class SearchController {
  constructor(private readonly globalSearch: GlobalSearchUseCase) {}

  @Get()
  // Route-level, this is a signed-in-only fan-out across all types. Part 2's
  // real work for search is per-type read filtering inside the use-case —
  // dropping result groups the caller can't read — which was never a
  // route-level gate.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Tìm kiếm toàn workspace' })
  async search(@AuthUser() auth: JwtPayload, @Query() query: SearchQueryDto) {
    return this.globalSearch.execute({
      tenantId: auth.tenantId,
      q: query.q,
      types: query.types,
      limit: query.limit,
    });
  }
}
