import { Body, Controller, ForbiddenException, Param, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Public } from '@core/decorators';
import { EntityNotFoundException } from '@core/exceptions';
import { AuditActor } from '@application/audit-log/domain/enums/audit.enums';
import { SetTestCaseResultUseCase } from '@application/reports/use-cases';
import { SetResultDto } from '@application/reports/dtos/set-result.dto';
import { ReportResponseDto } from '@application/reports/dtos/report.response.dto';
import { ReportMapper } from '@application/reports/mappers';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { ApiAuth, ApiKeyGuard } from '@presentation/api-keys/api-key.guard';
import { assertMayWrite } from '@presentation/mcp/mcp-scope';

/**
 * Public test-case API — authenticated by an `x-api-key` header (not JWT). Lets
 * CI/external tooling set a test case's result. Every change is audited as an
 * `api` actor.
 *
 * `ApiKeyGuard` only *authenticates*; the two ceilings an API-key write has to
 * clear — the key's own `scope`, then the key owner's permission — are enforced
 * here with the same helpers the MCP tools use. This is the only `ApiKeyGuard`
 * route outside `/mcp`, and it previously enforced neither, so a `read-only`
 * key could write a result and the owner's `report.write` was never consulted.
 */
@ApiTags('Public API')
@ApiSecurity('api-key')
@Public()
@UseGuards(ApiKeyGuard)
@Controller('public/testcases')
export class PublicTestcasesController {
  constructor(
    private readonly setResult: SetTestCaseResultUseCase,
    private readonly permissions: PermissionResolver,
  ) {}

  @Patch(':projectId/:shortId')
  @ApiOperation({ summary: 'Set a test case result by shortId (API key)' })
  async set(
    @Req() req: { apiAuth: ApiAuth },
    @Param('projectId') projectId: string,
    @Param('shortId') shortId: string,
    @Body() dto: SetResultDto,
  ): Promise<ReportResponseDto> {
    // Scope first: a read-only key is refused without a database round trip.
    const gate = await assertMayWrite(req.apiAuth, Permission.REPORT_WRITE, this.permissions);
    if (gate.isFailure) throw new ForbiddenException(gate.error as string);

    const { tenantId, name } = req.apiAuth;
    const result = await this.setResult.execute({
      tenantId,
      projectId,
      shortId,
      result: dto.result,
      actor: { type: AuditActor.API, id: 'api', name },
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return ReportMapper.toResponseDto(result.getValue());
  }
}
