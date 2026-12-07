import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '@core/decorators';
import { EntityNotFoundException } from '@core/exceptions';
import { GetPublicProjectUseCase } from '@application/projects/use-cases';
import { ProjectMapper } from '@application/projects/mappers';
import { ProjectResponseDto } from '@application/projects/dtos/project.response.dto';
import { ReportMapper } from '@application/reports/mappers';
import { ReportResponseDto } from '@application/reports/dtos/report.response.dto';
import { SignFileLinksUseCase } from '@application/storage/use-cases/sign-file-links.use-case';

interface PublicProjectView {
  project: ProjectResponseDto;
  reports: ReportResponseDto[];
}

/** Public read-only project view (no auth) resolved from a share token. */
@ApiTags('Public API')
@Public()
@Controller('public/projects')
export class PublicProjectsController {
  constructor(
    private readonly getPublic: GetPublicProjectUseCase,
    private readonly fileLinks: SignFileLinksUseCase,
  ) {}

  @Get(':token')
  @ApiOperation({ summary: 'Read-only project by share token' })
  async view(@Param('token') token: string): Promise<PublicProjectView> {
    const result = await this.getPublic.execute({ token });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    const { project, reports } = result.getValue();
    // A share-link reader has no session, so files go out as signed bucket URLs.
    return this.fileLinks.execute(project.tenantId, {
      project: ProjectMapper.toResponseDto(project),
      reports: ReportMapper.toResponseDtoArray(reports),
    });
  }
}
