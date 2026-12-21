import { ApiProperty } from '@nestjs/swagger';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { TeamIssueType, TeamStatusConfig } from '@application/teams/domain/enums/team.enums';
import { RoadmapColumn } from '@application/roadmaps/domain/types/roadmap-item.type';

/** A team an MCP client can file into, with the exact status keys it accepts. */
export class McpTeamDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: TeamIssueType })
  issueType: TeamIssueType;

  @ApiProperty({ description: 'Where issues of this kind land when no team is named' })
  isDefault: boolean;

  @ApiProperty({ description: 'The board columns — `key` is what `status` accepts' })
  statuses: TeamStatusConfig[];
}

export class McpRoadmapDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ description: 'Columns — `key` is what `phase` accepts' })
  columns: RoadmapColumn[];

  @ApiProperty()
  itemCount: number;
}

export class McpPersonDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;
}

/** One person and what they cover — what work is divided by. */
export class McpMemberDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ description: 'Role key' })
  role: string;

  @ApiProperty({ type: [String], description: 'Areas they cover; empty when none set' })
  expertise: string[];

  @ApiProperty({ description: 'Note on their strengths; empty when none set' })
  profileNote: string;
}

/**
 * Everything a client needs before its first write: who it is acting as, which
 * teams and roadmaps exist, and the exact keys their columns accept.
 */
export class McpContextResponseDto {
  @ApiProperty({ description: 'The API key label the call arrived on' })
  keyName: string;

  @ApiProperty({ description: 'The key owner — writes are attributed to them' })
  userName: string;

  @ApiProperty()
  userEmail: string;

  @ApiProperty({ type: [McpTeamDto] })
  teams: McpTeamDto[];

  @ApiProperty({ type: [McpRoadmapDto] })
  roadmaps: McpRoadmapDto[];

  @ApiProperty({ type: [McpPersonDto], description: 'Assignable people' })
  people: McpPersonDto[];

  @ApiProperty({
    description:
      'True when `teams` is empty because the key owner lacks "team.read", not because the '
      + 'workspace has no teams. An assistant that cannot tell the two apart will try to file '
      + 'an issue with no team and blame itself for the failure.',
  })
  teamsRestricted: boolean;

  @ApiProperty({
    description:
      'True when `roadmaps` is empty because the key owner lacks "roadmap.read", not because '
      + 'the workspace has none.',
  })
  roadmapsRestricted: boolean;

  @ApiProperty({
    description:
      'True when `people` is empty because the key owner lacks "user.read", not because the '
      + 'workspace has no members. Without it an empty list reads as "nobody to assign", and '
      + 'an assistant stops trying instead of saying who to ask.',
  })
  peopleRestricted: boolean;
}

/** What an MCP client gets back after creating an issue — enough to quote a
 *  reference and hand the user a link, without a follow-up read. */
export class McpIssueResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: IssueKind })
  kind: IssueKind;

  @ApiProperty({ description: 'Human reference, e.g. ENG-14' })
  shortId: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  teamId: string;

  @ApiProperty()
  teamName: string;

  @ApiProperty({
    type: [String],
    description: 'Names of everyone on the issue, primary first (empty = unassigned)',
  })
  assigneeNames: string[];

  @ApiProperty()
  severity: string;

  @ApiProperty()
  estimate: number;

  @ApiProperty()
  startDate: string;

  @ApiProperty()
  endDate: string;

  @ApiProperty({ description: 'In-app path, e.g. /issues/ENG-14' })
  link: string;

  @ApiProperty()
  updatedAt: Date;
}

/**
 * A file that now lives in the workspace's storage. `upload_file` returns it and
 * `update_issue`/`add_comment` take it back verbatim, so the round trip needs no
 * reshaping — the assistant hands the reply straight to the next call.
 */
export class McpUploadedFileDto {
  @ApiProperty({ description: 'Public URL — what an attachment field wants' })
  url: string;

  @ApiProperty({ description: 'The name it was stored under' })
  name: string;

  @ApiProperty({ description: 'MIME type it will be served as' })
  contentType: string;

  @ApiProperty({ description: 'Size in bytes' })
  size: number;
}

/**
 * A ticket URL that takes a file over multipart, so the bytes never pass through
 * the assistant's context the way a base64 `upload_file` payload does.
 */
export class McpUploadUrlDto {
  @ApiProperty({ description: 'POST a multipart body with a `file` field here — no auth header' })
  uploadUrl: string;

  @ApiProperty({ description: 'Seconds the URL stays valid' })
  expiresInSeconds: number;

  @ApiProperty({ description: 'Hard ceiling in bytes; the tenant’s per-type caps still apply' })
  maxBytes: number;

  @ApiProperty({ description: 'The command to run, field name and quoting already right' })
  curl: string;

  @ApiProperty({
    description:
      'Where the file will live — known up front on a direct upload (the PUT replies with no ' +
      'body); empty on the ticket route, whose JSON reply carries it',
  })
  url: string;
}

/** One subtask line under an issue detail — enough to quote and address it. */
export class McpSubtaskDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'Human reference, e.g. ENG-14' })
  shortId: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  status: string;
}

/** One comment for a tool reply — the whole body, as readable text. Replies carry
 *  their root's id in `parentId` so a one-level thread reads back correctly. */
export class McpCommentDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  authorName: string;

  @ApiProperty({
    description: 'The full body as text — line breaks kept, links and media as their URLs',
  })
  body: string;

  @ApiProperty({ type: [String], description: 'Image/video URLs attached under the comment' })
  images: string[];

  @ApiProperty({ description: 'Root comment id when this is a reply; empty for top-level' })
  parentId: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

/** What add_comment/update_comment hand back — enough to confirm and to link. */
export class McpCommentResultDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'The issue the comment lives on' })
  issueId: string;

  @ApiProperty({ description: 'Issue ref, e.g. ENG-14' })
  issueShortId: string;

  @ApiProperty()
  authorName: string;

  @ApiProperty({ description: 'The full body as text — line breaks kept' })
  body: string;

  @ApiProperty({ description: 'Root comment id when this is a reply; empty for top-level' })
  parentId: string;

  @ApiProperty({ description: 'In-app path to the issue, e.g. /issues/ENG-14' })
  link: string;
}

/** What add/update_backlog_item_comment hand back — enough to confirm and to link. */
export class McpBacklogItemCommentResultDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'The backlog item the comment lives on' })
  itemId: string;

  @ApiProperty({ description: 'Backlog item ref, e.g. RM-12' })
  itemShortId: string;

  @ApiProperty()
  authorName: string;

  @ApiProperty({ description: 'The full body as text — line breaks kept' })
  body: string;

  @ApiProperty({ description: 'Root comment id when this is a reply; empty for top-level' })
  parentId: string;

  @ApiProperty({ description: 'In-app path to the item' })
  link: string;
}

/** The trace delete_backlog_item_comment hands back. */
export class McpDeletedBacklogItemCommentDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'Backlog item ref the comment was on' })
  itemShortId: string;
}

/** The trace delete_backlog_item hands back — enough to confirm what went. */
export class McpDeletedBacklogItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'RM-6' })
  shortId: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  roadmapTitle: string;
}

/** The trace delete_comment hands back — enough to confirm what went. */
export class McpDeletedCommentResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'Issue ref the comment was on' })
  issueShortId: string;
}

/**
 * A full read of one issue: its flat fields, every subtask and the whole comment
 * thread. Nothing is capped here — a reply too long to send at once is paged by
 * the MCP tool instead.
 */
export class McpIssueDetailResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: IssueKind })
  kind: IssueKind;

  @ApiProperty({ description: 'Human reference, e.g. ENG-14' })
  shortId: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  description: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  teamId: string;

  @ApiProperty()
  teamName: string;

  @ApiProperty({ type: [String] })
  assigneeNames: string[];

  @ApiProperty()
  severity: string;

  @ApiProperty()
  estimate: number;

  @ApiProperty()
  startDate: string;

  @ApiProperty()
  endDate: string;

  @ApiProperty({ type: [String], description: 'Team label keys on the issue' })
  labelKeys: string[];

  @ApiProperty({ description: "Parent issue's reference ('' when top-level)", example: 'BUG-12' })
  parentShortId: string;

  @ApiProperty({ description: "Parent issue's title ('' when top-level)" })
  parentTitle: string;

  @ApiProperty({ type: [McpSubtaskDto], description: 'Every subtask visible to the key' })
  subtasks: McpSubtaskDto[];

  @ApiProperty({ description: 'Total subtasks on the issue' })
  subtaskCount: number;

  @ApiProperty({
    type: [McpUploadedFileDto],
    description:
      'Files on the issue (bug). Listed here because `update_issue.attachments` replaces the ' +
      'whole set — this is what a caller sends back to keep them.',
  })
  attachments: McpUploadedFileDto[];

  @ApiProperty({ type: [McpCommentDto], description: 'The whole thread, oldest first' })
  comments: McpCommentDto[];

  @ApiProperty({ description: 'Total comments on the issue' })
  commentCount: number;

  @ApiProperty({ description: 'In-app path, e.g. /issues/ENG-14' })
  link: string;

  @ApiProperty()
  updatedAt: Date;
}

/** The trace an MCP client gets back after a delete — enough to confirm what went. */
export class McpDeletedIssueResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: IssueKind })
  kind: IssueKind;

  @ApiProperty()
  shortId: string;

  @ApiProperty()
  title: string;
}

/** A doc, plus the page its text went into — the link has to point at a page. */
export class McpDocResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'The first page, where the body was written' })
  pageId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: [String] })
  tags: string[];

  @ApiProperty({ description: 'In-app path, e.g. /docs/<id>/<pageId>' })
  link: string;
}

/** What update_doc hands back — the doc's current state plus a note of what the
 *  call changed, so the assistant can confirm each part it asked for. */
export class McpUpdatedDocResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: [String] })
  tags: string[];

  @ApiProperty({ description: 'In-app path to a page of the doc, e.g. /docs/<id>/<pageId>' })
  link: string;

  @ApiProperty({ description: 'Human summary of what changed, e.g. "renamed, edited a page"' })
  changed: string;
}

/** One backlog item in a browse listing — flat, enough to pick and link one. */
export class McpBacklogItemBriefDto {
  @ApiProperty({ example: 'RM-6', description: 'Ref to quote or link against' })
  shortId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ description: 'The column the item sits in' })
  phase: string;

  @ApiProperty()
  status: string;

  @ApiProperty({ description: 'RICE, derived from reach × impact × confidence ÷ effort' })
  riceScore: number;

  @ApiProperty({ description: 'The roadmap the item belongs to' })
  roadmapTitle: string;

  @ApiProperty({ description: 'In-app path, e.g. /roadmaps/<id>/items/<itemId>' })
  link: string;
}

/** One relation touching an issue — flat, with the link id needed to unlink. */
export class McpIssueLinkDto {
  @ApiProperty({ description: 'Link id — pass to unlink_issues to remove the relation' })
  id: string;

  @ApiProperty({ description: 'Relation, from the asked-about issue’s perspective' })
  relationType: string;

  @ApiProperty({ description: 'The other issue’s ref' })
  targetShortId: string;

  @ApiProperty()
  targetTitle: string;

  @ApiProperty()
  targetStatus: string;
}

/** What link_issues hands back — enough to confirm the relation it created. */
export class McpLinkResultDto {
  @ApiProperty({ description: 'Source issue ref' })
  fromShortId: string;

  @ApiProperty({ description: 'Target issue ref' })
  toShortId: string;

  @ApiProperty({ description: 'The relation stored, from `from` to `to`' })
  relationType: string;
}

/** What unlink_issues hands back — the id of the relation that was removed. */
export class McpUnlinkResultDto {
  @ApiProperty({ description: 'The link id that was removed' })
  linkId: string;
}

export class McpBacklogItemResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'RM-6', description: 'Ref to quote back to the user' })
  shortId: string;

  @ApiProperty()
  roadmapId: string;

  @ApiProperty()
  roadmapTitle: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  phase: string;

  @ApiProperty()
  status: string;

  @ApiProperty({ description: 'RICE, derived from reach × impact × confidence ÷ effort' })
  riceScore: number;

  @ApiProperty({ description: 'In-app path, e.g. /roadmaps/<id>/items/<itemId>' })
  link: string;
}

/** One backlog item in full — what get_backlog_item and update_backlog_item hand back. */
export class McpBacklogItemDetailDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'RM-6' })
  shortId: string;

  @ApiProperty()
  roadmapId: string;

  @ApiProperty()
  roadmapTitle: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ description: 'Body as stored — HTML, the same markup the item page renders' })
  description: string;

  @ApiProperty({ description: 'Column key' })
  phase: string;

  @ApiProperty({ description: 'Column label, e.g. "Now"' })
  phaseLabel: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  difficulty: string;

  @ApiProperty()
  reach: number;

  @ApiProperty()
  impact: number;

  @ApiProperty()
  confidence: number;

  @ApiProperty()
  effort: number;

  @ApiProperty({ description: 'RICE, derived from reach × impact × confidence ÷ effort' })
  riceScore: number;

  @ApiProperty({ description: 'YYYY-MM-DD, empty when unset' })
  startDate: string;

  @ApiProperty({ description: 'YYYY-MM-DD, empty when unset' })
  endDate: string;

  @ApiProperty({ type: [String] })
  assigneeNames: string[];

  @ApiProperty({ description: 'Linked OKR, empty when unlinked' })
  okrLabel: string;

  @ApiProperty({ description: 'Who added the item, empty for legacy items' })
  createdByName: string;

  @ApiProperty({ description: 'Card cover — the first image in the description' })
  imageUrl: string;

  @ApiProperty({ description: 'In-app path, e.g. /roadmaps/<id>/items/<itemId>' })
  link: string;

  @ApiProperty({ description: 'Human summary of what changed — update_backlog_item only' })
  changed: string;

  @ApiProperty({
    type: [McpIssueResponseDto],
    description: 'Every task/bug filed under the item — get_backlog_item only',
  })
  tickets: McpIssueResponseDto[];

  @ApiProperty({
    type: [McpCommentDto],
    description: 'The item’s whole comment thread, oldest first — get_backlog_item only',
  })
  comments: McpCommentDto[];
}

/** One page of search_issues — the issues plus where that page sits. */
export class McpIssueSearchResultDto {
  @ApiProperty({ type: [McpIssueResponseDto] })
  issues: McpIssueResponseDto[];

  @ApiProperty({ description: 'Every issue the search matches, across all pages' })
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageCount: number;
}
