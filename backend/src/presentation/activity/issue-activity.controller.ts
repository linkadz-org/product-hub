import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, Requires, RequiresAny } from '@core/decorators';
import { JwtPayload, Permission } from '@core/interfaces';
import { EntityNotFoundException, ForbiddenDomainException } from '@core/exceptions';
import {
  GetIssueCommentsUseCase,
  CreateIssueCommentUseCase,
  UpdateIssueCommentUseCase,
  DeleteIssueCommentUseCase,
  COMMENT_FORBIDDEN,
  COMMENT_DELETE_FORBIDDEN,
} from '@application/activity/use-cases';
import { CreateCommentDto } from '@application/activity/dtos/create-comment.dto';
import { UpdateCommentDto } from '@application/activity/dtos/update-comment.dto';
import { CommentResponseDto } from '@application/activity/dtos/comment.response.dto';
import { CommentMapper } from '@application/activity/mappers';
import { readableIssueKinds } from '@application/issues/domain/issue-read-access';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';

/**
 * The one comment thread for issues — bugs and tasks share this route now that
 * they share the `issues` collection (`:issueId` is the issue's shared id).
 */
@ApiTags('Activity')
@ApiBearerAuth('JWT-auth')
@Controller('issues/:issueId/comments')
export class IssueActivityController {
  constructor(
    private readonly getComments: GetIssueCommentsUseCase,
    private readonly createComment: CreateIssueCommentUseCase,
    private readonly updateComment: UpdateIssueCommentUseCase,
    private readonly deleteComment: DeleteIssueCommentUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  @Get()
  // Kind-aware: a comment thread is a window onto its issue, so holding
  // either read admits the caller and the use-case then refuses the thread of
  // an issue whose kind they may not read — as a 404, never a 403.
  @RequiresAny(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG)
  @ApiOperation({ summary: 'List an issue’s activity (comments)' })
  async list(
    @AuthUser() auth: JwtPayload,
    @Param('issueId') issueId: string,
  ): Promise<CommentResponseDto[]> {
    const result = await this.getComments.execute({
      tenantId: auth.tenantId,
      issueId,
      readableKinds: readableIssueKinds(
        await this.permissions.permissionsFor(auth.tenantId, auth.userId),
      ),
    });
    // 'Issue not found' whether the issue is gone, another tenant's, or of a
    // kind this caller may not read — the three must be indistinguishable.
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return CommentMapper.toResponseDtoArray(result.getValue());
  }

  @Post()
  @Requires(Permission.COMMENT_WRITE)
  @ApiOperation({ summary: 'Add a comment (bug mentions notify the inbox)' })
  async create(
    @AuthUser() auth: JwtPayload,
    @Param('issueId') issueId: string,
    @Body() dto: CreateCommentDto,
  ): Promise<CommentResponseDto> {
    const result = await this.createComment.execute({
      tenantId: auth.tenantId,
      issueId,
      authorId: auth.userId,
      authorName: auth.name,
      dto,
    });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    return CommentMapper.toResponseDto(result.getValue());
  }

  @Patch(':commentId')
  @Requires(Permission.COMMENT_WRITE)
  @ApiOperation({ summary: 'Edit a comment (author or admin)' })
  async update(
    @AuthUser() auth: JwtPayload,
    @Param('issueId') issueId: string,
    @Param('commentId') commentId: string,
    @Body() dto: UpdateCommentDto,
  ): Promise<CommentResponseDto> {
    const result = await this.updateComment.execute({
      tenantId: auth.tenantId,
      issueId,
      commentId,
      userId: auth.userId,
      role: auth.role,
      dto,
    });
    if (result.isFailure) {
      const msg = result.error as string;
      if (msg === COMMENT_FORBIDDEN) throw new ForbiddenDomainException(msg);
      throw new EntityNotFoundException(msg);
    }
    return CommentMapper.toResponseDto(result.getValue());
  }

  @Delete(':commentId')
  @Requires(Permission.COMMENT_WRITE)
  @ApiOperation({ summary: 'Delete a comment (author or admin)' })
  async remove(
    @AuthUser() auth: JwtPayload,
    @Param('issueId') issueId: string,
    @Param('commentId') commentId: string,
  ): Promise<{ ok: true }> {
    const result = await this.deleteComment.execute({
      tenantId: auth.tenantId,
      issueId,
      commentId,
      userId: auth.userId,
      role: auth.role,
    });
    if (result.isFailure) {
      const msg = result.error as string;
      if (msg === COMMENT_DELETE_FORBIDDEN) throw new ForbiddenDomainException(msg);
      throw new EntityNotFoundException(msg);
    }
    return { ok: true };
  }
}
