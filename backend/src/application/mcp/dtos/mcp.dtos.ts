import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BugSeverity, IssueKind } from '@application/issues/domain/enums/issue.enums';
import {
  RoadmapDifficulty,
  RoadmapItemStatus,
} from '@application/roadmaps/domain/enums/roadmap.enums';
import { UpdateUserProfileDto } from '@application/users/dtos/update-user-profile.dto';

/**
 * MCP request shapes. Every reference to another record accepts *either* an id
 * or the human name — an assistant reads "file it under QC" long before it reads
 * a uuid, and forcing it to look one up first turns one tool call into three.
 * Resolution lives server-side so any future transport inherits it.
 */
/**
 * One stored file as it hangs off an issue — the exact shape `upload_file` hands
 * back, so an assistant passes the reply straight through without reshaping it.
 *
 * Declared before the DTOs that carry it: `@ApiPropertyOptional({ type: [...] })`
 * reads the class at decoration time, so a later declaration would be in its
 * temporal dead zone and blow up on import.
 */
export class McpAttachmentDto {
  @ApiProperty({ description: 'Public URL from upload_file' })
  @IsString()
  @IsNotEmpty()
  url: string;

  @ApiProperty({ description: 'Display name shown on the issue' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ description: 'MIME type — decides whether it previews inline' })
  @IsOptional()
  @IsString()
  contentType?: string;

  @ApiPropertyOptional({ description: 'Size in bytes' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  size?: number;
}

export class McpCreateIssueDto {
  @ApiProperty({ enum: IssueKind, description: 'task or bug' })
  @IsEnum(IssueKind)
  kind: IssueKind;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional({ description: 'Plain text or HTML' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: "Team id or name. Defaults to the workspace's team for the kind" })
  @IsOptional()
  @IsString()
  team?: string;

  @ApiPropertyOptional({ description: "Status key or column label. Defaults to the team's first column" })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Assignee user id, name or email' })
  @IsOptional()
  @IsString()
  assignee?: string;

  @ApiPropertyOptional({ enum: BugSeverity, description: 'Bugs only' })
  @IsOptional()
  @IsEnum(BugSeverity)
  severity?: BugSeverity;

  @ApiPropertyOptional({ description: 'Story points — tasks only' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimate?: number;

  @ApiPropertyOptional({ description: 'ISO date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'ISO date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Backlog (roadmap) item id to file this under — its roadmap is resolved for you',
  })
  @IsOptional()
  @IsString()
  backlogItemId?: string;

  @ApiPropertyOptional({
    description:
      'Parent issue ref (ENG-14) or id — creates this as a subtask nested under it (task).',
  })
  @IsOptional()
  @IsString()
  parent?: string;

  @ApiPropertyOptional({
    type: [McpAttachmentDto],
    description:
      'Files to attach as the issue is filed (each already in storage — call upload_file first).',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => McpAttachmentDto)
  attachments?: McpAttachmentDto[];
}

/**
 * Put a file in the workspace's storage. MCP is JSON-RPC — there is no multipart
 * and no file transfer in the protocol itself — so the bytes ride base64-encoded
 * in `data`, which is what an assistant holds anyway once it has read a
 * screenshot off disk. What comes back is the public URL; attaching it to an
 * issue or a comment is a second, separate call, exactly as it is in the web app.
 */
export class McpUploadFileDto {
  @ApiProperty({
    example: 'checkout-500.png',
    description: 'File name including its extension — the extension decides the stored type',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiProperty({ description: 'The file bytes, base64-encoded. A `data:…;base64,…` URL is accepted' })
  @IsString()
  @IsNotEmpty()
  data: string;

  @ApiPropertyOptional({
    description: 'MIME type. Only needed when the name carries no (or an unusual) extension',
  })
  @IsOptional()
  @IsString()
  contentType?: string;
}

/**
 * Ask for an upload URL. Nothing about the file is promised up front — the name
 * is only used to write the example command, and the real name, type and size
 * come off the multipart body when the ticket is spent.
 */
/**
 * The ceiling on a direct-to-storage MCP upload: the largest per-type cap a
 * tenant can set in Settings → Storage (2000MB). The tenant's own cap is the real
 * gate; this only stops a number no setting could ever allow. One S3 PUT takes
 * up to 5GB, so the provider is not what binds here.
 */
export const MCP_DIRECT_UPLOAD_MAX_BYTES = 2000 * 1024 * 1024;

export class McpCreateUploadUrlDto {
  @ApiPropertyOptional({
    example: 'checkout-500.png',
    description:
      'File name WITH its extension — it renders the command, and with `size` it sets the stored type',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  /**
   * The file's exact size in bytes. Given (with `name`), the URL is signed by
   * the storage provider and the bytes go straight there — past the CDN in front
   * of the API, which refuses any request body over ~100MB. Without it the URL is
   * the API's own ticket route, and that ceiling applies.
   */
  @ApiPropertyOptional({ example: 52428800, description: 'Exact size in bytes — enables direct upload' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MCP_DIRECT_UPLOAD_MAX_BYTES)
  size?: number;
}

/** Read one issue in full — the ref (`ENG-14`) or its uuid. */
export class McpGetIssueDto {
  @ApiProperty({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsString()
  @IsNotEmpty()
  issue: string;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Page of a reply too long to send at once — the reply says when there is more',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

/**
 * Patch an issue. Every field but `issue` is optional and only the ones sent
 * change. `assignee` and `labels` REPLACE the whole set (they are not additive).
 * There is no `status` here — moving an issue between columns is `set_issue_status`
 * — and no `team`, which the update use-case cannot change.
 */
export class McpUpdateIssueDto {
  // Optional at the DTO layer because the REST route supplies it from the `:issue`
  // path segment; the JSON-RPC tool requires it via its own zod schema.
  @ApiPropertyOptional({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsOptional()
  @IsString()
  issue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: 'Plain text or HTML — replaces the description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description:
      'Names/emails, comma-separated — REPLACES the whole assignee set. "" unassigns everyone',
  })
  @IsOptional()
  @IsString()
  assignee?: string;

  @ApiPropertyOptional({ description: "Team cycle to commit to; '' leaves the cycle" })
  @IsOptional()
  @IsString()
  cycleId?: string;

  @ApiPropertyOptional({ description: 'Story points — tasks only' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimate?: number;

  @ApiPropertyOptional({ enum: BugSeverity, description: 'Bugs only' })
  @IsOptional()
  @IsEnum(BugSeverity)
  severity?: BugSeverity;

  @ApiPropertyOptional({ description: "Start date YYYY-MM-DD; '' clears it" })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: "End date YYYY-MM-DD; '' clears it" })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: "Parent issue ref/id to nest under; '' detaches (task)" })
  @IsOptional()
  @IsString()
  parent?: string;

  @ApiPropertyOptional({ description: "Backlog item ref/id to link; '' unlinks" })
  @IsOptional()
  @IsString()
  backlogItem?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Team label keys — REPLACES the whole label set ([] clears them)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  labels?: string[];

  @ApiPropertyOptional({
    type: [McpAttachmentDto],
    description:
      'Files on the issue (from upload_file) — REPLACES the whole set ([] clears them). ' +
      'Read the issue first and send its existing attachments back alongside the new one.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => McpAttachmentDto)
  attachments?: McpAttachmentDto[];
}

/** Move an issue to another status column (validated against the team's board). */
export class McpSetStatusDto {
  // Supplied by the REST `:issue` path segment; required in the JSON-RPC schema.
  @ApiPropertyOptional({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsOptional()
  @IsString()
  issue?: string;

  @ApiProperty({ description: "Status key or column label — one of the team board's columns" })
  @IsString()
  @IsNotEmpty()
  status: string;
}

/** Delete an issue. Refused if the issue still has subtasks. */
export class McpDeleteIssueDto {
  @ApiProperty({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsString()
  @IsNotEmpty()
  issue: string;
}

/** List every comment on an issue (thread order), by its ref or uuid. */
export class McpListCommentsDto {
  @ApiProperty({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsString()
  @IsNotEmpty()
  issue: string;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Page of a reply too long to send at once — the reply says when there is more',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

/**
 * Add a comment (or a reply) to an issue thread. `mentions` are names/emails —
 * resolved to userIds server-side, so the @mention ping reaches the right person.
 */
export class McpAddCommentDto {
  // Supplied by the REST `:issue` path segment; required in the JSON-RPC schema.
  @ApiPropertyOptional({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsOptional()
  @IsString()
  issue?: string;

  @ApiProperty({ description: 'Comment body — Markdown, HTML or plain text (Markdown is converted)' })
  @IsString()
  @IsNotEmpty()
  body: string;

  @ApiPropertyOptional({
    description: 'Id of the comment being replied to (from list_comments/get_issue)',
  })
  @IsOptional()
  @IsString()
  replyTo?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'People to mention by name or email — resolved to users for you',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mentions?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Image or video URLs from upload_file / create_upload_url, shown under the comment body',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];
}

/**
 * Edit a comment by its id. Only the author or an admin/product key owner may.
 * `mentions` REPLACES the set (names/emails); pass `[]` to clear them.
 */
export class McpUpdateCommentDto {
  // Both ids come from the REST path (`/issues/:issue/comments/:comment`); the
  // JSON-RPC tool requires them via its zod schema.
  @ApiPropertyOptional({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsOptional()
  @IsString()
  issue?: string;

  @ApiPropertyOptional({ description: 'Comment id (from list_comments/get_issue)' })
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional({ description: 'New body — Markdown, HTML or plain text (Markdown is converted)' })
  @IsOptional()
  @IsString()
  body?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Names/emails — REPLACES the mention set ([] clears them)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mentions?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Image or video URLs — REPLACES the comment’s media ([] clears them)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];
}

/** Delete a comment by its id (author or admin/product only). */
export class McpDeleteCommentDto {
  @ApiProperty({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsString()
  @IsNotEmpty()
  issue: string;

  @ApiProperty({ description: 'Comment id (from list_comments/get_issue)' })
  @IsString()
  @IsNotEmpty()
  comment: string;
}

export class McpCreateBacklogItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional({ description: 'Roadmap id or title. Defaults to the only roadmap when there is one' })
  @IsOptional()
  @IsString()
  roadmap?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Column key or label — Now / Next / Later, or a custom one' })
  @IsOptional()
  @IsString()
  phase?: string;

  @ApiPropertyOptional({ enum: RoadmapItemStatus })
  @IsOptional()
  @IsEnum(RoadmapItemStatus)
  status?: RoadmapItemStatus;

  @ApiPropertyOptional({ enum: RoadmapDifficulty })
  @IsOptional()
  @IsEnum(RoadmapDifficulty)
  difficulty?: RoadmapDifficulty;

  // The board scores RICE on 1–5 for every input (not the classic mixed scales),
  // so the same bounds the item page enforces apply here. Default 3 across the
  // board — a score of 9, exactly what the app's own "+ Add" creates.
  @ApiPropertyOptional({ description: 'RICE reach, 1–5', default: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  reach?: number;

  @ApiPropertyOptional({ description: 'RICE impact, 1–5', default: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  impact?: number;

  @ApiPropertyOptional({ description: 'RICE confidence, 1–5', default: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  confidence?: number;

  @ApiPropertyOptional({ description: 'RICE effort, 1–5', default: 3 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(5)
  effort?: number;

  @ApiPropertyOptional({ description: 'ISO date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'Target end date, ISO (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Image or video URLs from upload_file / create_upload_url, appended to the description',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional({
    description:
      'Owner name(s) or email(s), comma-separated. On update this REPLACES the set; "" clears it.',
  })
  @IsOptional()
  @IsString()
  assignee?: string;
}

/** Read one backlog item in full — description included. */
export class McpGetBacklogItemDto {
  @ApiProperty({ description: 'Backlog item ref (RM-12) or id' })
  @IsString()
  @IsNotEmpty()
  item: string;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Page of a reply too long to send at once — the reply says when there is more',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

/**
 * Edit one backlog item. Every field is optional and only what is sent changes;
 * `description` REPLACES the body, and `images` are appended to whichever body
 * the item ends up with. The item stays on its roadmap — `phase` moves it
 * between that roadmap's columns.
 */
export class McpUpdateBacklogItemDto extends PartialType(
  OmitType(McpCreateBacklogItemDto, ['roadmap'] as const),
) {
  // Optional at the DTO layer because the REST route supplies it from the `:item`
  // path segment; the JSON-RPC tool requires it via its own zod schema.
  @ApiPropertyOptional({ description: 'Backlog item ref (RM-12) or id' })
  @IsOptional()
  @IsString()
  item?: string;
}

/**
 * Delete a backlog item. Refused while tickets are still filed under it — they
 * would keep pointing at an item that no longer exists.
 */
export class McpDeleteBacklogItemDto {
  @ApiProperty({ description: 'Backlog item ref (RM-12) or id' })
  @IsString()
  @IsNotEmpty()
  item: string;
}

/** Every comment on a backlog item (thread order). */
export class McpListBacklogItemCommentsDto {
  @ApiProperty({ description: 'Backlog item ref (RM-12) or id' })
  @IsString()
  @IsNotEmpty()
  item: string;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Page of a reply too long to send at once — the reply says when there is more',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

/** Comment (or reply) on a backlog item — the same thread the item page shows. */
export class McpAddBacklogItemCommentDto extends OmitType(McpAddCommentDto, ['issue'] as const) {
  // Supplied by the REST `:item` path segment; required in the JSON-RPC schema.
  @ApiPropertyOptional({ description: 'Backlog item ref (RM-12) or id' })
  @IsOptional()
  @IsString()
  item?: string;
}

/** Edit a backlog-item comment by its id (author or admin/product only). */
export class McpUpdateBacklogItemCommentDto extends OmitType(McpUpdateCommentDto, [
  'issue',
] as const) {
  @ApiPropertyOptional({ description: 'Backlog item ref (RM-12) or id' })
  @IsOptional()
  @IsString()
  item?: string;
}

/** Delete a backlog-item comment by its id (author or admin/product only). */
export class McpDeleteBacklogItemCommentDto {
  @ApiProperty({ description: 'Backlog item ref (RM-12) or id' })
  @IsString()
  @IsNotEmpty()
  item: string;

  @ApiProperty({ description: 'Comment id (from list_backlog_item_comments/get_backlog_item)' })
  @IsString()
  @IsNotEmpty()
  comment: string;
}

/**
 * A doc is a container whose writing lives in its pages, and it is created with
 * one page named after it — so a doc and its opening page arrive together here,
 * rather than making an assistant call twice to end up with any text at all.
 */
export class McpCreateDocDto {
  @ApiProperty({ example: 'Discovery — Ads Connect' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title: string;

  @ApiPropertyOptional({
    description: 'The first page body as HTML; Markdown is accepted and converted',
  })
  @IsOptional()
  @IsString()
  content?: string;

  @ApiPropertyOptional({ type: [String], description: 'Free-text tags for the docs hub filter' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
}

/**
 * A new page to append to an existing doc — its own title and (optional) body.
 * The body converts through `docBodyToHtml` just like `content`, so Markdown and
 * a ```mermaid fence become real page blocks rather than literal text.
 */
export class McpAppendPageDto {
  @ApiProperty({ description: 'Title for the new page' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title: string;

  @ApiPropertyOptional({ description: 'Page body — HTML, Markdown or a ```mermaid fence' })
  @IsOptional()
  @IsString()
  content?: string;
}

/**
 * Edit a doc that already exists. `title`/`tags` change the doc itself; `content`
 * REPLACES the body of one page (the given `page`, or the first page when omitted);
 * `appendPage` adds a new page instead of editing one. Every field is optional —
 * pass only the change you mean. `content` and `appendPage.content` are converted
 * exactly like create_doc (HTML kept as-is, Markdown and ```mermaid rendered).
 */
export class McpUpdateDocDto {
  // Supplied by the REST `:doc` path segment; required in the JSON-RPC schema.
  @ApiPropertyOptional({ description: 'Doc ref (DOC-…) or id' })
  @IsOptional()
  @IsString()
  doc?: string;

  @ApiPropertyOptional({ description: 'Rename the doc' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;

  @ApiPropertyOptional({ type: [String], description: 'REPLACES the whole tag list' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ description: 'Id of the page to edit; omitted = the doc’s first page' })
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional({
    description: 'New page body — REPLACES the whole body. HTML, Markdown or a ```mermaid fence',
  })
  @IsOptional()
  @IsString()
  content?: string;

  @ApiPropertyOptional({ type: McpAppendPageDto, description: 'Add a new page instead of editing' })
  @IsOptional()
  @ValidateNested()
  @Type(() => McpAppendPageDto)
  appendPage?: McpAppendPageDto;
}

/** `expertise` / `profileNote` are the web form's own fields and limits. */
export class McpUpdateMemberProfileDto extends UpdateUserProfileDto {
  // Supplied by the REST `:person` path segment.
  @ApiPropertyOptional({ description: 'Name, email or user id; omitted = the key owner' })
  @IsOptional()
  @IsString()
  person?: string;
}

/** Lookup before creating, so an assistant can spot a duplicate itself. */
export class McpSearchIssuesDto {
  @ApiPropertyOptional({ description: 'Free-text match on title / reference' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: IssueKind })
  @IsOptional()
  @IsEnum(IssueKind)
  kind?: IssueKind;

  @ApiPropertyOptional({ description: 'Team id or name' })
  @IsOptional()
  @IsString()
  team?: string;

  @ApiPropertyOptional({
    description: 'Assignee name, email, or user id — filters issues assigned to that owner.',
  })
  @IsOptional()
  @IsString()
  assignee?: string;

  @ApiPropertyOptional({
    description: "Parent issue ref (ENG-14) or id — lists that issue's subtasks.",
  })
  @IsOptional()
  @IsString()
  parent?: string;

  @ApiPropertyOptional({
    description:
      'Backlog (roadmap) item ref (RM-6) or id — lists the tickets linked to that item.',
  })
  @IsOptional()
  @IsString()
  backlog?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;

  @ApiPropertyOptional({ default: 1, minimum: 1, description: 'Page of results — the reply says how many there are' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;
}

/** Browse a roadmap's backlog items, so an assistant can pick one to link/file under. */
export class McpListBacklogItemsDto {
  @ApiPropertyOptional({ description: 'Roadmap title or id. Omit to list every roadmap.' })
  @IsOptional()
  @IsString()
  roadmap?: string;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Page of a reply too long to send at once — the reply says when there is more',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

/** Create a typed relation between two issues (task↔task or bug↔bug). */
export class McpLinkIssuesDto {
  @ApiProperty({ description: 'Source issue ref (ENG-14 / QC-103) or id' })
  @IsString()
  @IsNotEmpty()
  from: string;

  @ApiProperty({ description: 'Target issue ref (ENG-14 / QC-103) or id' })
  @IsString()
  @IsNotEmpty()
  to: string;

  @ApiProperty({
    description:
      'Peer relation from `from` to `to` — blocks, blocked-by, related-to, duplicate-of. ' +
      'Parent/child is not a link: set `parent` on the child via update_issue.',
  })
  @IsString()
  @IsNotEmpty()
  type: string;
}

/** List every relation touching an issue (each carries the link id for unlink). */
export class McpListLinksDto {
  // Supplied by the REST `:issue` path segment; required in the JSON-RPC schema.
  @ApiPropertyOptional({ description: 'Issue ref (ENG-14 / QC-103) or id' })
  @IsOptional()
  @IsString()
  issue?: string;
}

/** Remove one relation by its link id (from list_links). */
export class McpUnlinkIssuesDto {
  // Supplied by the REST `:link` path segment; required in the JSON-RPC schema.
  @ApiPropertyOptional({ description: 'Link id (from list_links)' })
  @IsOptional()
  @IsString()
  link?: string;
}
