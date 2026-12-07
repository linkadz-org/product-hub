import { Module } from '@nestjs/common';
import { RouterModule } from '@nestjs/core';
import { HealthModule } from './health/health.module';
import { AuthPresentationModule } from './auth/auth.module';
import { UsersPresentationModule } from './users/users.module';
import { ProjectsPresentationModule } from './projects/projects.module';
import { GroupsPresentationModule } from './groups/groups.module';
import { ReportsPresentationModule } from './reports/reports.module';
import { AuditLogPresentationModule } from './audit-log/audit-log.module';
import { IssuesPresentationModule } from './issues/issues.module';
import { TeamsPresentationModule } from './teams/teams.module';
import { ActivityPresentationModule } from './activity/activity.module';
import { InboxPresentationModule } from './inbox/inbox.module';
import { FavouritesPresentationModule } from './favourites/favourites.module';
import { ReactionsPresentationModule } from './reactions/reactions.module';
import { IssueLinksPresentationModule } from './issue-links/issue-links.module';
import { RoadmapsPresentationModule } from './roadmaps/roadmaps.module';
import { DocsPresentationModule } from './docs/docs.module';
import { MilestonesPresentationModule } from './milestones/milestones.module';
import { ApiKeysPresentationModule } from './api-keys/api-keys.module';
import { McpPresentationModule } from './mcp/mcp.module';
import { PublicPresentationModule } from './public/public.module';
import { AppSettingsPresentationModule } from './app-settings/app-settings.module';
import { StoragePresentationModule } from './storage/storage.module';
import { PlatformPresentationModule } from './platform/platform.module';
import { IntegrationsPresentationModule } from './integrations/integrations.module';
import { SearchPresentationModule } from './search/search.module';
import { SavedViewsPresentationModule } from './saved-views/saved-views.module';
import { ActivityLogPresentationModule } from './activity-log/activity-log.module';
import { RolesPresentationModule } from './roles/roles.module';

/**
 * Mounts every feature's presentation module at a URL path prefix (routes end up
 * under `/v1/<prefix>` thanks to URI versioning). Add new feature modules here.
 *
 * Groups live under a nested path (`projects/:projectId/groups`), declared on the
 * controller itself, so its module is imported without a RouterModule prefix.
 */
@Module({
  imports: [
    HealthModule,
    AuthPresentationModule,
    UsersPresentationModule,
    ProjectsPresentationModule,
    GroupsPresentationModule,
    ReportsPresentationModule,
    AuditLogPresentationModule,
    IssuesPresentationModule,
    TeamsPresentationModule,
    ActivityPresentationModule,
    InboxPresentationModule,
    FavouritesPresentationModule,
    ReactionsPresentationModule,
    // Controller is @Controller('issue-links') → /v1/issue-links, so no RouterModule prefix.
    IssueLinksPresentationModule,
    RoadmapsPresentationModule,
    DocsPresentationModule,
    MilestonesPresentationModule,
    ApiKeysPresentationModule,
    // Controller is @Controller('mcp') → /v1/mcp, so no RouterModule prefix.
    McpPresentationModule,
    PublicPresentationModule,
    AppSettingsPresentationModule,
    // Controller is @Controller('uploads') → /v1/uploads, so it's imported like
    // AppSettings (no RouterModule prefix entry needed).
    StoragePresentationModule,
    // The vendor console. Same process, separate URL space and separate token —
    // nothing under /v1/platform is reachable with a workspace JWT.
    PlatformPresentationModule,
    // Controllers are @Controller('integrations/github') and @Controller('code-links'),
    // so no RouterModule prefix. GitHub is told the first of those verbatim, which
    // is why its path is spelled out rather than assembled from a prefix here.
    IntegrationsPresentationModule,
    // Controller is @Controller('search') → /v1/search, so no RouterModule prefix.
    SearchPresentationModule,
    // Controller is @Controller('saved-views') → /v1/saved-views, so no RouterModule prefix.
    SavedViewsPresentationModule,
    // Controller is @Controller('activity') → /v1/activity, so no RouterModule prefix.
    ActivityLogPresentationModule,
    RolesPresentationModule,
    RouterModule.register([
      { path: 'health', module: HealthModule },
      { path: 'auth', module: AuthPresentationModule },
      { path: 'users', module: UsersPresentationModule },
      { path: 'projects', module: ProjectsPresentationModule },
      { path: 'issues', module: IssuesPresentationModule },
      { path: 'teams', module: TeamsPresentationModule },
      { path: 'roadmaps', module: RoadmapsPresentationModule },
      { path: 'docs', module: DocsPresentationModule },
      { path: 'milestones', module: MilestonesPresentationModule },
      { path: 'platform', module: PlatformPresentationModule },
      { path: 'roles', module: RolesPresentationModule },
    ]),
  ],
})
export class PresentationModule {}
