import { Controller, Delete, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedOnly, AuthUser, Requires } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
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
 * unconditionally on every issue and roadmap item detail page, for every
 * role — narrowing it needs a read-shaped permission that doesn't exist yet,
 * which is deliberately out of scope here.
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
  ) {}

  @Get()
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Commits and pull requests linked to an issue or backlog item' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Query() query: GetCodeLinksQueryDto,
  ): Promise<CodeLinkResponseDto[]> {
    const result = await this.getLinks.execute({
      tenantId: auth.tenantId,
      subjectId: query.subjectId,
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
