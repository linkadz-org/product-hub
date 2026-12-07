import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedOnly } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { readableIssueKinds } from '@application/issues/domain/issue-read-access';
import {
  GetInboxUseCase,
  MarkInboxSeenUseCase,
  MarkInboxItemReadUseCase,
} from '@application/inbox/use-cases';
import { InboxResponseDto } from '@application/inbox/dtos/inbox.response.dto';
import { MarkInboxReadDto } from '@application/inbox/dtos/mark-inbox-read.dto';

@ApiTags('Inbox')
@ApiBearerAuth('JWT-auth')
@Controller('inbox')
export class InboxController {
  constructor(
    private readonly getInbox: GetInboxUseCase,
    private readonly markSeen: MarkInboxSeenUseCase,
    private readonly markItemRead: MarkInboxItemReadUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  @Get()
  // Own *feed*, but not own *content*: every row quotes somebody else's
  // entity — a bug's title and reporter, or the body of a bug/doc comment.
  // No single `@Requires` can gate that, because one response mixes issue
  // rows and doc rows, so the route stays `@AuthenticatedOnly()` and the
  // caller's reach is resolved here and applied per item inside the
  // use-case. Rows the caller may not read are omitted *and* uncounted.
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Your inbox — mentions + assigned bugs' })
  async inbox(@AuthUser() auth: JwtPayload): Promise<InboxResponseDto> {
    // One resolution, two answers — the resolver caches, but reading the set
    // once keeps the two bits provably from the same snapshot.
    const perms = await this.permissions.permissionsFor(auth.tenantId, auth.userId);
    const result = await this.getInbox.execute({
      tenantId: auth.tenantId,
      userId: auth.userId,
      readableKinds: readableIssueKinds(perms),
      canReadDocs: perms.has(Permission.DOC_READ),
    });
    return result.getValue();
  }

  @Post('seen')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Mark all notifications read' })
  async seen(@AuthUser() auth: JwtPayload): Promise<{ ok: true }> {
    // Recomputes the inbox, so it needs the same reach the list route
    // resolves — "mark all read" must not acknowledge rows the caller was
    // never shown.
    const perms = await this.permissions.permissionsFor(auth.tenantId, auth.userId);
    await this.markSeen.execute({
      userId: auth.userId,
      tenantId: auth.tenantId,
      readableKinds: readableIssueKinds(perms),
      canReadDocs: perms.has(Permission.DOC_READ),
    });
    return { ok: true };
  }

  @Post('read')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'Mark one notification read (by its key)' })
  async read(
    @AuthUser() auth: JwtPayload,
    @Body() dto: MarkInboxReadDto,
  ): Promise<{ ok: true }> {
    await this.markItemRead.execute({
      userId: auth.userId,
      tenantId: auth.tenantId,
      key: dto.key,
    });
    return { ok: true };
  }
}
