import { Controller, Delete, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedOnly, AuthUser, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { readableIssueKinds } from '@application/issues/domain/issue-read-access';
import {
  ConnectGitHubUseCase,
  DisconnectGitHubUseCase,
  GetCodeLinksUseCase,
  GetGitHubConnectionUseCase,
} from '@application/integrations/use-cases';
import {
  CodeLinkResponseDto,
  GetCodeLinksQueryDto,
} from '@application/integrations/dtos/code-link.dtos';
import {
  ConnectedGitHubDto,
  GitHubConnectionDto,
} from '@application/integrations/dtos/github-connection.dtos';

/**
 * The workspace-facing half of the GitHub link: reading what arrived, and the
 * admin screen that sets it up.
 *
 * Managing the connection requires `INTEGRATION_MANAGE`, matching the other
 * credential sections in Settings. Reading linked commits/PRs only requires
 * being signed in: the list backs the "Development" panel that renders
 * unconditionally on every issue and roadmap item detail page, for every role
 * (ruling R15 — a manage-shaped gate here would break product, tester and
 * developer, and the panel only renders on a page the caller already opened).
 *
 * What the route gate cannot express is that a *row* is not neutral — branch
 * names and commit subjects quote the issue's ref and title. So the caller's
 * per-kind issue read is resolved here and applied inside the use-case, per
 * subject: an issue of an unreadable kind answers with the empty list a
 * subject with no commits gives. A backlog item's rows quote its `RM-…` ref
 * and title the same way, so flat `roadmap.read` is resolved here too.
 */
@ApiTags('Integrations')
@ApiBearerAuth('JWT-auth')
@Controller('code-links')
export class CodeLinksController {
  constructor(
    private readonly getLinks: GetCodeLinksUseCase,
    private readonly getConnection: GetGitHubConnectionUseCase,
    private readonly connect: ConnectGitHubUseCase,
    private readonly disconnect: DisconnectGitHubUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Commits and pull requests linked to an issue or backlog item' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: GetCodeLinksQueryDto,
  ): Promise<CodeLinkResponseDto[]> {
    const held = await this.permissions.permissionsFor(auth.tenantId, auth.userId);
    const result = await this.getLinks.execute({
      tenantId: auth.tenantId,
      subjectId: query.subjectId,
      readableKinds: readableIssueKinds(held),
      // Flat, unlike the issue read: `roadmap.read` doesn't vary by roadmap,
      // and the rows say which subject they belong to themselves.
      canReadRoadmapItems: held.has(Permission.ROADMAP_READ),
    });
    return result.getValue();
  }

  @Get('github')
  @Requires(Permission.INTEGRATION_MANAGE)
  @ApiOperation({ summary: "The workspace's GitHub connection (admin)" })
  async github(@AuthUser() auth: JwtPayload): Promise<GitHubConnectionDto> {
    const result = await this.getConnection.execute({ tenantId: auth.tenantId });
    return result.getValue();
  }

  @Post('github/connect')
  @Requires(Permission.INTEGRATION_MANAGE)
  @ApiOperation({
    summary: 'Mint a webhook URL and signing secret (admin). Repeating this replaces both.',
  })
  async connectGitHub(@AuthUser() auth: JwtPayload): Promise<ConnectedGitHubDto> {
    const result = await this.connect.execute({ tenantId: auth.tenantId });
    return result.getValue();
  }

  @Delete('github')
  @Requires(Permission.INTEGRATION_MANAGE)
  @ApiOperation({ summary: 'Disconnect GitHub — the webhook URL stops answering (admin)' })
  async disconnectGitHub(@AuthUser() auth: JwtPayload): Promise<GitHubConnectionDto> {
    const result = await this.disconnect.execute({ tenantId: auth.tenantId });
    return result.getValue();
  }
}
