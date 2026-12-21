import { apiRootOf } from '@presentation/storage/api-root-url';
import { Injectable } from '@nestjs/common';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { ConfigService } from '@nestjs/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { Result } from '@shared/logic/result';
import { BugSeverity, IssueKind } from '@application/issues/domain/enums/issue.enums';
import {
  RoadmapDifficulty,
  RoadmapItemStatus,
} from '@application/roadmaps/domain/enums/roadmap.enums';
import {
  McpAddBacklogItemCommentDto,
  McpAddCommentDto,
  McpCreateBacklogItemDto,
  McpCreateDocDto,
  McpCreateIssueDto,
  McpDeleteBacklogItemCommentDto,
  McpDeleteBacklogItemDto,
  McpDeleteCommentDto,
  McpDeleteIssueDto,
  McpGetBacklogItemDto,
  McpGetIssueDto,
  McpLinkIssuesDto,
  McpListBacklogItemCommentsDto,
  McpListBacklogItemsDto,
  McpListCommentsDto,
  McpListLinksDto,
  McpSearchIssuesDto,
  McpSetStatusDto,
  McpUnlinkIssuesDto,
  McpUpdateBacklogItemCommentDto,
  McpUpdateBacklogItemDto,
  McpUpdateCommentDto,
  McpUpdateDocDto,
  McpUpdateIssueDto,
  McpUpdateMemberProfileDto,
  McpUploadFileDto,
  McpCreateUploadUrlDto,
  MCP_DIRECT_UPLOAD_MAX_BYTES,
} from '@application/mcp/dtos/mcp.dtos';
import {
  McpBugStatsDto,
  McpCycleBurndownDto,
  McpListCyclesDto,
  McpTeamVelocityDto,
} from '@application/mcp/dtos/mcp-analytics.dtos';
import {
  McpBacklogItemBriefDto,
  McpBacklogItemCommentResultDto,
  McpBacklogItemDetailDto,
  McpBacklogItemResponseDto,
  McpCommentDto,
  McpCommentResultDto,
  McpContextResponseDto,
  McpDeletedBacklogItemCommentDto,
  McpDeletedBacklogItemDto,
  McpDeletedCommentResponseDto,
  McpDeletedIssueResponseDto,
  McpDocResponseDto,
  McpIssueDetailResponseDto,
  McpIssueLinkDto,
  McpIssueResponseDto,
  McpIssueSearchResultDto,
  McpLinkResultDto,
  McpMemberDto,
  McpUnlinkResultDto,
  McpUpdatedDocResponseDto,
  McpUploadedFileDto,
  McpUploadUrlDto,
} from '@application/mcp/dtos/mcp.response.dto';
import {
  McpBugStatsResponseDto,
  McpCycleSummaryDto,
  McpVelocityResponseDto,
} from '@application/mcp/dtos/mcp-analytics.response.dto';
import {
  CycleBurndownGroupDto,
  CycleBurndownResponseDto,
} from '@application/cycles/dtos/cycle.dtos';
import {
  GetMcpContextUseCase,
  McpActor,
  McpAddBacklogItemCommentUseCase,
  McpAddCommentUseCase,
  McpCreateBacklogItemUseCase,
  McpCreateDocUseCase,
  McpCreateIssueUseCase,
  McpDeleteBacklogItemCommentUseCase,
  McpDeleteBacklogItemUseCase,
  McpDeleteCommentUseCase,
  McpDeleteIssueUseCase,
  McpGetBacklogItemUseCase,
  McpGetBugStatsUseCase,
  McpGetCycleBurndownUseCase,
  McpGetIssueUseCase,
  McpGetTeamVelocityUseCase,
  McpLinkIssuesUseCase,
  McpListBacklogItemCommentsUseCase,
  McpListBacklogItemsUseCase,
  McpListCommentsUseCase,
  McpListCyclesUseCase,
  McpListLinksUseCase,
  McpSearchIssuesUseCase,
  McpSetStatusUseCase,
  McpUnlinkIssuesUseCase,
  McpUpdateBacklogItemCommentUseCase,
  McpUpdateBacklogItemUseCase,
  McpUpdateCommentUseCase,
  McpUpdateDocUseCase,
  McpUpdateIssueUseCase,
  McpListMembersUseCase,
  McpUpdateMemberProfileUseCase,
  McpUploadFileUseCase,
  McpCreateUploadUrlUseCase,
} from '@application/mcp/use-cases';
import {
  assertMayDelete,
  assertMayRead,
  assertMayWrite,
  bugStatsReads,
  ISSUE_READS,
  ISSUE_READS_WITH_TEAM_NAME,
  ReadRequirement,
} from './mcp-scope';
import {
  MAX_EXPERTISE,
  MAX_EXPERTISE_LENGTH,
  MAX_PROFILE_NOTE_LENGTH,
} from '@application/users/dtos/update-user-profile.dto';
import { pageOf } from './mcp-paging';

/** Version advertised to the client during the MCP handshake. */
const SERVER_VERSION = '1.0.0';

/**
 * Whoever the session is currently acting for. Held by reference rather than
 * captured: a session outlives the request that opened it, so the tools read the
 * actor at *call* time — the key it was last seen with, not the first one.
 */
export interface McpActorHolder {
  actor: McpActor;
  /**
   * This API's own base URL (`https://host/v1/mcp`), read off the request that
   * opened the session rather than from config: `APP_BASE_URL` is the *web app*,
   * and an upload URL built from it would point at the frontend. Taking it from
   * the request also means it is right behind whatever proxy is in front,
   * without a second env var to keep in sync.
   */
  apiUrl: string;
}

/** An MCP tool reply. Text only — these tools answer in prose, not structures. */
interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

const text = (body: string): ToolResult => ({ content: [{ type: 'text', text: body }] });
const failure = (body: string): ToolResult => ({
  isError: true,
  content: [{ type: 'text', text: body }],
});

/**
 * Runs a write call only if BOTH gates pass: the key's `scope` (the coarse
 * ceiling its holder chose) and the key OWNER's `permission` (what the same
 * person may do over HTTP, resolved fresh from the database).
 *
 * The permission argument is the one the corresponding REST route declares
 * with `@Requires`, so a tool call and a click are refused for the same
 * reason. Scope alone could never say this: three tiers cannot project onto a
 * 44-permission catalogue, which is how a `developer` key came to write docs
 * the HTTP API denies them.
 */
function gated<T>(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
  call: () => Promise<Result<T>>,
): Promise<Result<T>> {
  return assertMayWrite(actor, permission, permissions).then((gate) =>
    gate.isFailure ? Result.fail<T>(gate.error as string) : call(),
  );
}

/**
 * Runs a read call only if the key OWNER holds `mcp.read` **and** every
 * `requires` entry — the domain permission the HTTP route for the same data
 * declares with `@Requires` / `@RequiresAny`.
 *
 * No scope gate: every scope tier may read. `mcp.read` is the one the seeded
 * `tester` and `guest` are denied (`OPEN_READS_DENIED`); before Task 11 **no**
 * MCP read checked even that, and before Task 11b `mcp.read` was the whole
 * bar — so a custom role holding `apikey.manage` + `mcp.read` and nothing
 * else could mint a key and read every roadmap, cycle and issue the app
 * refuses that same person. `mcp.read` says a key may speak MCP, not that
 * its owner may read roadmaps; `requires` says which domain.
 *
 * `list_workspace` passes **no** `requires` on purpose: it is one tool
 * returning teams, roadmaps and people, each with its own HTTP permission,
 * so it is gated *per block* inside `GetMcpContextUseCase` (shared with the
 * REST mirror). A caller without `team.read` gets no teams — not an error
 * that hides the roadmaps they may in fact read.
 */
function gatedRead<T>(
  actor: McpActor,
  permissions: PermissionResolver,
  requires: ReadRequirement[],
  call: () => Promise<Result<T>>,
): Promise<Result<T>> {
  return assertMayRead(actor, permissions, ...requires).then((gate) =>
    gate.isFailure ? Result.fail<T>(gate.error as string) : call(),
  );
}

/** As {@link gated}, but for a destructive tool — a delete needs the delete scope,
 *  a strictly higher bar than write, on top of the owner's permission. */
function gatedDelete<T>(
  actor: McpActor,
  permission: Permission,
  permissions: PermissionResolver,
  call: () => Promise<Result<T>>,
): Promise<Result<T>> {
  return assertMayDelete(actor, permission, permissions).then((gate) =>
    gate.isFailure ? Result.fail<T>(gate.error as string) : call(),
  );
}

/** The `page` argument every long read takes — nothing is cut, a long reply pages. */
const pageArg = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe('Page of a long reply (default 1). Nothing is truncated — the reply ends by saying when there is a next page.');

/** The error-handling wrapper each `register*` is handed. */
type Run = <T>(
  call: (actor: McpActor) => Promise<Result<T>>,
  describe: (value: T) => string,
) => Promise<ToolResult>;

/**
 * Builds the MCP server that `/v1/mcp` speaks. One instance per session, because
 * an `McpServer` is bound to a single transport.
 *
 * The tools are a thin surface over the same use-cases the web app calls: name
 * resolution ("QC", "Next", "Aaron"), defaults and validation all live in
 * `application/mcp`, so a tool call and a click produce identical records. A name
 * that cannot be resolved comes back as an error *listing the valid choices*,
 * which is what lets an assistant correct itself instead of guessing.
 */
@Injectable()
export class McpServerFactory {
  /** Workspace base URL, so a tool reply carries a link the user can click. */
  private readonly appUrl: string;

  constructor(
    private readonly getContext: GetMcpContextUseCase,
    private readonly createIssue: McpCreateIssueUseCase,
    private readonly getIssue: McpGetIssueUseCase,
    private readonly updateIssue: McpUpdateIssueUseCase,
    private readonly setStatus: McpSetStatusUseCase,
    private readonly deleteIssue: McpDeleteIssueUseCase,
    private readonly listComments: McpListCommentsUseCase,
    private readonly addComment: McpAddCommentUseCase,
    private readonly updateComment: McpUpdateCommentUseCase,
    private readonly deleteComment: McpDeleteCommentUseCase,
    private readonly createBacklogItem: McpCreateBacklogItemUseCase,
    private readonly createDoc: McpCreateDocUseCase,
    private readonly updateDoc: McpUpdateDocUseCase,
    private readonly searchIssues: McpSearchIssuesUseCase,
    private readonly listBacklogItems: McpListBacklogItemsUseCase,
    private readonly linkIssues: McpLinkIssuesUseCase,
    private readonly listLinks: McpListLinksUseCase,
    private readonly unlinkIssues: McpUnlinkIssuesUseCase,
    private readonly listCycles: McpListCyclesUseCase,
    private readonly cycleBurndown: McpGetCycleBurndownUseCase,
    private readonly velocity: McpGetTeamVelocityUseCase,
    private readonly bugStats: McpGetBugStatsUseCase,
    private readonly uploadFile: McpUploadFileUseCase,
    private readonly createUploadUrl: McpCreateUploadUrlUseCase,
    /**
     * Required, never `@Optional()`: an optional dependency on an
     * authorization check is fail-open — a module that forgot to wire it
     * would hand every MCP key the write reach of an admin.
     */
    private readonly permissions: PermissionResolver,
    private readonly getBacklogItem: McpGetBacklogItemUseCase,
    private readonly updateBacklogItem: McpUpdateBacklogItemUseCase,
    private readonly deleteBacklogItem: McpDeleteBacklogItemUseCase,
    private readonly listBacklogItemComments: McpListBacklogItemCommentsUseCase,
    private readonly addBacklogItemComment: McpAddBacklogItemCommentUseCase,
    private readonly updateBacklogItemComment: McpUpdateBacklogItemCommentUseCase,
    private readonly deleteBacklogItemComment: McpDeleteBacklogItemCommentUseCase,
    private readonly listMembers: McpListMembersUseCase,
    private readonly updateMemberProfile: McpUpdateMemberProfileUseCase,
    config: ConfigService,
  ) {
    this.appUrl = (config.get<string>('APP_BASE_URL') ?? 'http://localhost:3001').replace(/\/$/, '');
  }

  create(holder: McpActorHolder): McpServer {
    const server = new McpServer({ name: 'product-os', version: SERVER_VERSION });

    // The client names itself in the handshake, which is more trustworthy than
    // the `x-mcp-client` header the actor was built from — prefer it once it is
    // there, so the workspace history reads "claude-code/2.1.0".
    const actorOf = (): McpActor => {
      const info = server.server.getClientVersion();
      if (!info?.name) return holder.actor;
      return { ...holder.actor, clientName: `${info.name}/${info.version || '0'}`.slice(0, 80) };
    };

    /** Every tool funnels through here, so a bad name reads as guidance. */
    const run: Run = async (call, describe) => {
      try {
        const result = await call(actorOf());
        if (result.isFailure) return failure(result.error as string);
        return text(describe(result.getValue()));
      } catch (err) {
        return failure(`Product OS could not complete that: ${(err as Error).message}`);
      }
    };

    this.registerListWorkspace(server, run);
    this.registerListMembers(server, run);
    this.registerUpdateMemberProfile(server, run);
    this.registerCreateUploadUrl(server, run, holder.apiUrl);
    this.registerUploadFile(server, run, apiRootOf(holder.apiUrl));
    this.registerSearchIssues(server, run);
    this.registerGetIssue(server, run);
    this.registerCreateIssue(server, run);
    this.registerUpdateIssue(server, run);
    this.registerSetStatus(server, run);
    this.registerDeleteIssue(server, run);
    this.registerListComments(server, run);
    this.registerAddComment(server, run);
    this.registerUpdateComment(server, run);
    this.registerDeleteComment(server, run);
    this.registerCreateBacklogItem(server, run);
    this.registerListBacklogItems(server, run);
    this.registerGetBacklogItem(server, run);
    this.registerUpdateBacklogItem(server, run);
    this.registerDeleteBacklogItem(server, run);
    this.registerListBacklogItemComments(server, run);
    this.registerAddBacklogItemComment(server, run);
    this.registerUpdateBacklogItemComment(server, run);
    this.registerDeleteBacklogItemComment(server, run);
    this.registerCreateDoc(server, run);
    this.registerUpdateDoc(server, run);
    this.registerLinkIssues(server, run);
    this.registerListLinks(server, run);
    this.registerUnlinkIssues(server, run);
    this.registerListCycles(server, run);
    this.registerCycleBurndown(server, run);
    this.registerVelocity(server, run);
    this.registerBugStats(server, run);

    return server;
  }

  /* ── Tools ──────────────────────────────────────────────────────────────── */

  private registerListWorkspace(server: McpServer, run: Run): void {
    registerTool(
      server,
      'list_workspace',
      {
        title: 'List the Product OS workspace',
        description:
          'Teams (with the exact status keys their boards accept), roadmaps (with their column keys) ' +
          'and the people who can be assigned. Call this before creating anything so you use real ' +
          'names — bugs go to bug teams, tasks to task teams. For who is good at what, call list_members.',
        annotations: { readOnlyHint: true },
      },
      () =>
        run<McpContextResponseDto>(
          (actor) => gatedRead(actor, this.permissions, [], () => this.getContext.execute({ actor })),
          (ctx) => this.describeWorkspace(ctx),
        ),
    );
  }

  private registerListMembers(server: McpServer, run: Run): void {
    registerTool<{ page?: number }>(
      server,
      'list_members',
      {
        title: 'List people and what they cover',
        description:
          'Everybody who can take work, with the areas each person covers and a note on their ' +
          'strengths. Call this BEFORE dividing or assigning tasks, and match each task to the ' +
          'person whose areas fit it. Someone with no areas set is unknown, not unsuitable — say so ' +
          'instead of guessing. To see how much a person already has, use search_issues with ' +
          '`assignee`. Suspended accounts are left out.',
        inputSchema: { page: pageArg },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpMemberDto[]>(
          (actor) => gatedRead(actor, this.permissions, [Permission.USER_READ], () => this.listMembers.execute({ actor })),
          (members) =>
            members.length
              ? pageOf(members.map(describeMember).join('\n'), 'list_members', dto?.page)
              : 'No active people in this workspace.',
        ),
    );
  }

  private registerUpdateMemberProfile(server: McpServer, run: Run): void {
    registerTool<McpUpdateMemberProfileDto>(
      server,
      'update_member_profile',
      {
        title: 'Edit what a person covers',
        description:
          'Set the areas a person covers and/or the note on their strengths, as list_members shows ' +
          'them. `expertise` REPLACES the whole list, so include the areas to keep; a field left out ' +
          'is unchanged. Omit `person` to edit the key owner’s own profile; editing anybody else ' +
          'needs "user.manage". Everyone in the workspace can read this, so keep it to working ' +
          'strengths.',
        inputSchema: {
          person: z.string().optional().describe('Name, email or id — omit for the key owner'),
          expertise: z
            .array(z.string().max(MAX_EXPERTISE_LENGTH))
            .max(MAX_EXPERTISE)
            .optional()
            .describe('Areas they cover, e.g. ["Budget", "Ad status"] — REPLACES the list; [] clears it'),
          profileNote: z
            .string()
            .max(MAX_PROFILE_NOTE_LENGTH)
            .optional()
            .describe('Note on their strengths — an empty string clears it'),
        },
      },
      (dto) =>
        run<McpMemberDto>(
          (actor) => gated(actor, Permission.USER_READ, this.permissions, () => this.updateMemberProfile.execute({ actor, dto })),
          (member) => `Updated profile:\n${describeMember(member)}`,
        ),
    );
  }

  /**
   * The one tool that moves bytes. MCP itself carries no files, so the payload is
   * base64 — and the reply is a URL, not a record: attaching it is `update_issue`
   * (bug attachments) or `add_comment` (images), the same two steps the web app
   * takes. Saying so in the description matters, because an assistant that
   * uploads and stops has produced a file nobody will ever find.
   */
  private registerUploadFile(server: McpServer, run: Run, apiBase: string): void {
    registerTool<McpUploadFileDto>(
      server,
      'upload_file',
      {
        title: 'Upload a file to the workspace storage',
        description:
          'Store a small file by sending its bytes base64-encoded in `data`. Use `create_upload_url` ' +
          'instead whenever the file is on disk — this tool carries the whole file through the ' +
          'conversation, which is slow, costly, and caps out around 7MB. This one is for the case ' +
          'where you already hold the bytes and there is no shell. Uploading does NOT attach ' +
          'anything: pass the returned URL to `update_issue` (`attachments`, for a bug), ' +
          '`add_comment` (`images`) or `create_backlog_item`/`update_backlog_item` (`images`) to ' +
          'make it show up. Accepted: images, video, PDF, Office ' +
          'documents, csv/txt/md.',
        inputSchema: {
          name: z
            .string()
            .min(1)
            .describe('File name WITH its extension (checkout-500.png) — the extension sets the type'),
          data: z
            .string()
            .min(1)
            .describe('The file bytes, base64-encoded. A `data:<type>;base64,<bytes>` URL also works'),
          contentType: z
            .string()
            .optional()
            .describe('MIME type — only needed when the name has no usable extension'),
        },
      },
      (dto) =>
        run<McpUploadedFileDto>(
          (actor) => gated(actor, Permission.UPLOAD_CREATE, this.permissions, () => this.uploadFile.execute({ actor, dto, apiBase })),
          (f) =>
            `Uploaded ${f.name} (${describeSize(f.size)}) → ${f.url}\n\n` +
            'Not attached to anything yet — pass this to update_issue `attachments` or add_comment ' +
            '`images`.',
        ),
    );
  }

  /**
   * The way out of base64. `upload_file` puts the whole file in the JSON-RPC
   * body, so every byte is read into the assistant's context on the way past —
   * a real screenshot can cost more context than the conversation it belongs to,
   * and past ~7MB it does not fit at all. This hands back a URL instead: one
   * `curl` sends the file straight from disk to storage.
   *
   * With `size` it is a URL signed by the storage provider itself, so a recording
   * skips the CDN in front of the API (which 413s any body over ~100MB). The
   * description leans hard on passing it — an assistant left to choose sends the
   * bare name, and then a long screen capture fails for no reason it can see.
   *
   * The reply is a command, not a description of one. An assistant asked to
   * "POST multipart" invents the field name; given the line to run, it runs it.
   */
  private registerCreateUploadUrl(server: McpServer, run: Run, apiUrl: string): void {
    registerTool<McpCreateUploadUrlDto>(
      server,
      'create_upload_url',
      {
        title: 'Get a URL to upload a file to',
        description:
          'Prefer this over `upload_file` for anything real — a screenshot, a recording, a log. It ' +
          'returns a short-lived URL you upload to with one shell command, so the file goes from ' +
          'disk to storage without passing through the conversation (which is what makes ' +
          '`upload_file` lossy for big or high-resolution files). ALWAYS pass `name` and `size` ' +
          '(exact bytes: `wc -c < file`): the URL then goes straight to storage, so videos up to ' +
          'the workspace’s video limit (as high as 2000MB) upload in one go. Without `size` the ' +
          'upload goes through the API, which a proxy caps at ~100MB. Run the returned `curl` line ' +
          'unchanged apart from the path; it prints the stored file’s `url` (or replies with JSON ' +
          'carrying it). Uploading does NOT attach anything: ' +
          'pass that `url` to `update_issue` (`attachments`, for a bug), `add_comment` (`images`) or ' +
          '`create_backlog_item`/`update_backlog_item` (`images`).',
        // NOT read-only, despite returning only a URL: it mints a short-lived
        // upload credential, is gated on `upload.create`, and a read-only key
        // is refused it. Advertising `readOnlyHint` here told clients a write
        // was side-effect-free — the unsafe direction for a client deciding
        // what to auto-approve. Found by the derived tool-surface check in
        // `mcp-permission-gate.spec.ts`, which compares the annotation
        // against the gate each tool actually goes through.
        annotations: {},
        inputSchema: {
          name: z
            .string()
            .optional()
            .describe('The file you are about to send, WITH its extension (demo.mp4) — the extension sets its type'),
          size: z
            .number()
            .int()
            .positive()
            .max(MCP_DIRECT_UPLOAD_MAX_BYTES)
            .optional()
            .describe('Exact size in bytes (`wc -c < file`). Pass it — it lifts the ~100MB proxy limit'),
        },
      },
      (dto) =>
        run<McpUploadUrlDto>(
          (actor) =>
            gated(actor, Permission.UPLOAD_CREATE, this.permissions, () =>
              this.createUploadUrl.execute({ actor, dto, baseUrl: apiUrl, apiBase: apiRootOf(apiUrl) }),
            ),
          (t) =>
            t.url
              ? `Direct upload URL ready (valid ${Math.round(t.expiresInSeconds / 60)} minutes, ` +
                `straight to storage). Run:\n\n  ${t.curl}\n\n` +
                'Replace the path with the real file — it must be exactly the `size` you gave, or ' +
                `storage answers 403. On success it prints the file's URL:\n\n  ${t.url}\n\n` +
                'Attach that with update_issue `attachments` or add_comment `images`. Nothing is ' +
                'attached until you do.'
              : `Upload URL ready (valid ${Math.round(t.expiresInSeconds / 60)} minutes, up to ` +
                `${describeSize(t.maxBytes)}, though a proxy refuses bodies over ~100MB — pass ` +
                '`size` for bigger files). Run:\n\n  ' +
                `${t.curl}\n\n` +
                'Replace the path with the real file. The reply is JSON — take its `url` and attach it ' +
                'with update_issue `attachments` or add_comment `images`. Nothing is attached until you do.',
        ),
    );
  }

  private registerSearchIssues(server: McpServer, run: Run): void {
    registerTool<McpSearchIssuesDto>(
      server,
      'search_issues',
      {
        title: 'Search issues',
        description:
          'Find existing tasks and bugs by title or reference. Use it before creating to avoid filing ' +
          'a duplicate, or to quote an issue back to the user. Pass `parent` to list an issue’s ' +
          'subtasks, `backlog` to list every ticket filed under a roadmap backlog item, or `assignee` ' +
          'to list issues assigned to an owner by name, email, or user id.',
        inputSchema: {
          search: z.string().optional().describe('Free text matched against title and reference'),
          kind: z.nativeEnum(IssueKind).optional(),
          team: z.string().optional().describe('Team name or id'),
          assignee: z
            .string()
            .optional()
            .describe('Owner/assignee name, email, or user id'),
          parent: z
            .string()
            .optional()
            .describe('Parent issue ref (e.g. ENG-14) or id — returns that issue’s subtasks'),
          backlog: z
            .string()
            .optional()
            .describe('Backlog item ref (e.g. RM-6) or id — returns the tickets linked to it'),
          limit: z.number().int().min(1).max(100).optional().describe('Issues per page — default 50, max 100'),
          page: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe('Page of the results (default 1) — the reply says how many pages there are'),
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpIssueSearchResultDto>(
          (actor) => gatedRead(actor, this.permissions, [...ISSUE_READS_WITH_TEAM_NAME], () => this.searchIssues.execute({ actor, dto })),
          (r) => this.describeSearch(r, dto.limit ?? 50),
        ),
    );
  }

  private registerCreateIssue(server: McpServer, run: Run): void {
    registerTool<McpCreateIssueDto>(
      server,
      'create_issue',
      {
        title: 'Create a task or bug',
        description:
          'File a task or bug on a team board in Product OS. Team, status and assignee accept plain ' +
          'names ("QC", "In progress", "Aaron") — an unknown one comes back with the valid choices ' +
          'instead of guessing. Omit `team` to use the workspace default for the kind. Pass `parent` ' +
          'to create this as a subtask under an existing issue, and `attachments` (URLs from ' +
          'upload_file) to file it with its screenshots or screen recording already on it.',
        inputSchema: {
          kind: z.nativeEnum(IssueKind).describe('task = work to do, bug = a defect'),
          title: z.string().min(1),
          description: z.string().optional().describe('Markdown, HTML or plain text — line breaks are kept; ![alt](url) embeds an uploaded image'),
          team: z.string().optional().describe('Team name or id — must own this kind of issue'),
          status: z
            .string()
            .optional()
            .describe("Status key or column label; defaults to the board's first column"),
          assignee: z
            .string()
            .optional()
            .describe('Person name or email; several, comma-separated, to share the issue'),
          severity: z.nativeEnum(BugSeverity).optional().describe('Bugs only'),
          estimate: z.number().min(0).optional().describe('Story points — tasks only'),
          startDate: z.string().optional().describe('YYYY-MM-DD'),
          endDate: z.string().optional().describe('YYYY-MM-DD'),
          backlogItemId: z
            .string()
            .optional()
            .describe(
              'Roadmap backlog item ref (e.g. RM-6) or id to file this under, as delivery work for it',
            ),
          parent: z
            .string()
            .optional()
            .describe('Parent issue ref (e.g. ENG-14) or id — creates this as a subtask under it'),
          attachments: z
            .array(
              z.object({
                url: z.string().describe('Public URL returned by upload_file'),
                name: z.string().describe('Display name on the issue'),
                contentType: z.string().optional(),
                size: z.number().min(0).optional(),
              }),
            )
            .optional()
            .describe(
              'Files to hang on the new issue — call upload_file first and pass what it returns. ' +
                'Screenshots and clips preview on the issue page; anything else lists as a file.',
            ),
        },
      },
      (dto) =>
        run<McpIssueResponseDto>(
          (actor) => gated(actor, Permission.ISSUE_WRITE, this.permissions, () => this.createIssue.execute({ actor, dto })),
          (issue) => `Created ${issue.shortId} — ${issue.title}\n\n${this.describeIssue(issue)}`,
        ),
    );
  }

  private registerGetIssue(server: McpServer, run: Run): void {
    registerTool<McpGetIssueDto>(
      server,
      'get_issue',
      {
        title: 'Read one issue in full',
        description:
          'Read a single task or bug by its reference — each team mints its own prefix, so refs look ' +
          'like "ENG-14" or "QC-8" (list_workspace shows each team) — or by id. Returns its status, team, ' +
          'assignees, description, labels, attachments, EVERY subtask and EVERY comment in full — ' +
          'nothing is truncated. A very long issue is split into pages; the reply ends by saying ' +
          'so, and you pass `page` for the rest. Call this before update_issue or delete_issue so ' +
          'you edit from the current state.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          page: pageArg,
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpIssueDetailResponseDto>(
          (actor) => gatedRead(actor, this.permissions, [...ISSUE_READS_WITH_TEAM_NAME], () => this.getIssue.execute({ actor, dto })),
          (issue) => pageOf(this.describeIssueDetail(issue), 'get_issue', dto.page),
        ),
    );
  }

  private registerUpdateIssue(server: McpServer, run: Run): void {
    registerTool<McpUpdateIssueDto>(
      server,
      'update_issue',
      {
        title: 'Update a task or bug',
        description:
          'Patch an existing task or bug — only the fields you pass change. `assignee` and `labels` ' +
          'REPLACE the whole set, they do not add to it: to keep the current people/labels, include ' +
          'them; pass "" to `assignee` (or [] to `labels`) to clear them. To MOVE an issue between ' +
          'status columns use set_issue_status, not this tool — there is no `status` here and no way ' +
          'to change the team. `parent` nests the issue as a subtask ("" detaches); `backlogItem` ' +
          'links it to a roadmap item ("" unlinks). Names and refs resolve like create_issue.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          title: z.string().optional(),
          description: z
            .string()
            .optional()
            .describe(
              'Markdown, HTML or plain text — REPLACES the description; line breaks are kept and ' +
                '![alt](url) embeds an uploaded image',
            ),
          assignee: z
            .string()
            .optional()
            .describe('Names/emails, comma-separated — REPLACES the whole set; "" unassigns everyone'),
          cycleId: z.string().optional().describe("Team cycle to commit to; '' leaves the cycle"),
          estimate: z.number().min(0).optional().describe('Story points — tasks only'),
          severity: z.nativeEnum(BugSeverity).optional().describe('Bugs only'),
          startDate: z.string().optional().describe("YYYY-MM-DD; '' clears"),
          endDate: z.string().optional().describe("YYYY-MM-DD; '' clears"),
          parent: z.string().optional().describe("Parent issue ref/id to nest under; '' detaches"),
          backlogItem: z.string().optional().describe("Backlog item ref/id to link; '' unlinks"),
          labels: z
            .array(z.string())
            .optional()
            .describe('Team label keys/names — REPLACES the whole set ([] clears)'),
          attachments: z
            .array(
              z.object({
                url: z.string().describe('Public URL returned by upload_file'),
                name: z.string().describe('Display name on the issue'),
                contentType: z.string().optional(),
                size: z.number().min(0).optional(),
              }),
            )
            .optional()
            .describe(
              'Files on the issue — REPLACES the whole set ([] clears). Call upload_file first, and ' +
                'get_issue to read the existing attachments so you can send them back alongside ' +
                'the new one instead of dropping them.',
            ),
        },
      },
      (dto) =>
        run<McpIssueResponseDto>(
          (actor) => gated(actor, Permission.ISSUE_WRITE, this.permissions, () => this.updateIssue.execute({ actor, dto })),
          (issue) => `Updated ${issue.shortId} — ${issue.title}\n\n${this.describeIssue(issue)}`,
        ),
    );
  }

  private registerSetStatus(server: McpServer, run: Run): void {
    registerTool<McpSetStatusDto>(
      server,
      'set_issue_status',
      {
        title: 'Move an issue to another status',
        description:
          'Move a task or bug into a different status column on its board — the Kanban drag. `status` ' +
          'accepts a column key or its label ("In progress", "Done") and is validated against the ' +
          "issue's own team board; an unknown one comes back with the valid columns. This is the only " +
          'way to change status — update_issue does not touch it.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          status: z.string().describe("Status key or column label on the issue's board"),
        },
      },
      (dto) =>
        run<McpIssueResponseDto>(
          (actor) => gated(actor, Permission.ISSUE_WRITE, this.permissions, () => this.setStatus.execute({ actor, dto })),
          (issue) => `Moved ${issue.shortId} → ${issue.status}\n\n${this.describeIssue(issue)}`,
        ),
    );
  }

  private registerDeleteIssue(server: McpServer, run: Run): void {
    registerTool<McpDeleteIssueDto>(
      server,
      'delete_issue',
      {
        title: 'Delete a task or bug',
        description:
          'Permanently delete a task or bug by ref or id. This cannot be undone. It is REFUSED when ' +
          'the issue still has subtasks — the reply lists them so you can move or delete them first. ' +
          'Deleting a bug needs an admin/product key owner. Requires a key with delete access.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
        },
        annotations: { destructiveHint: true },
      },
      (dto) =>
        run<McpDeletedIssueResponseDto>(
          (actor) => gatedDelete(actor, Permission.ISSUE_DELETE, this.permissions, () => this.deleteIssue.execute({ actor, dto })),
          (issue) => `Deleted ${issue.shortId || issue.id} — ${issue.title}`,
        ),
    );
  }

  private registerListComments(server: McpServer, run: Run): void {
    registerTool<McpListCommentsDto>(
      server,
      'list_comments',
      {
        title: 'List an issue’s comments',
        description:
          'Read the full comment thread on a task or bug by its ref ("ENG-14") or id. Each line shows ' +
          'the comment id (pass it to update_comment/delete_comment), the author, when it was posted ' +
          'and the whole body, with its images/videos as URLs; replies are shown indented under the ' +
          'comment they answer. Every comment comes back — a long thread pages (`page`).',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          page: pageArg,
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpCommentDto[]>(
          (actor) => gatedRead(actor, this.permissions, [ISSUE_READS], () => this.listComments.execute({ actor, dto })),
          (comments) =>
            comments.length
              ? pageOf(
                  `${comments.length} comment(s):\n\n${this.describeComments(comments)}`,
                  'list_comments',
                  dto.page,
                )
              : 'No comments yet.',
        ),
    );
  }

  private registerAddComment(server: McpServer, run: Run): void {
    registerTool<McpAddCommentDto>(
      server,
      'add_comment',
      {
        title: 'Comment on an issue',
        description:
          'Post a comment on a task or bug. Set `replyTo` to a comment id (from list_comments or ' +
          'get_issue) to reply — threads are one level deep, so a reply to a reply attaches to its ' +
          'root. `mentions` takes people by name or email ("Aaron", "jane@acme.co"); they are ' +
          'resolved to users and pinged, so write the @name in the body AND list them here.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          body: z
            .string()
            .min(1)
            .describe('Comment text — Markdown, HTML or plain text. ```code``` and **bold** render, line breaks are kept.'),
          replyTo: z.string().optional().describe('Comment id to reply to'),
          mentions: z
            .array(z.string())
            .optional()
            .describe('People to notify, by name or email'),
          images: z
            .array(z.string())
            .optional()
            .describe('Image or video URLs from create_upload_url / upload_file, shown under the comment'),
        },
      },
      (dto) =>
        run<McpCommentResultDto>(
          (actor) => gated(actor, Permission.COMMENT_WRITE, this.permissions, () => this.addComment.execute({ actor, dto })),
          (c) => `Commented on ${c.issueShortId}\n\n${this.url(c.link)}`,
        ),
    );
  }

  private registerUpdateComment(server: McpServer, run: Run): void {
    registerTool<McpUpdateCommentDto>(
      server,
      'update_comment',
      {
        title: 'Edit a comment',
        description:
          'Edit a comment by its id (from list_comments or get_issue). Only the comment’s author, or ' +
          'an admin/product key owner, may edit it — otherwise it is refused. `mentions` REPLACES the ' +
          'set (names/emails); pass [] to clear them, or omit it to leave them unchanged.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          comment: z.string().describe('Comment id to edit'),
          body: z.string().optional().describe('New body — Markdown, HTML or plain text; line breaks are kept'),
          mentions: z
            .array(z.string())
            .optional()
            .describe('Names/emails — REPLACES the mention set ([] clears)'),
          images: z
            .array(z.string())
            .optional()
            .describe('Image/video URLs — REPLACES the comment’s media ([] clears)'),
        },
      },
      (dto) =>
        run<McpCommentResultDto>(
          (actor) => gated(actor, Permission.COMMENT_WRITE, this.permissions, () => this.updateComment.execute({ actor, dto })),
          (c) => `Updated comment on ${c.issueShortId}\n\n${this.url(c.link)}`,
        ),
    );
  }

  private registerDeleteComment(server: McpServer, run: Run): void {
    registerTool<McpDeleteCommentDto>(
      server,
      'delete_comment',
      {
        title: 'Delete a comment',
        description:
          'Permanently delete a comment by its id (from list_comments or get_issue). This cannot be ' +
          'undone. Only the comment’s author, or an admin/product key owner, may delete it. Requires ' +
          'a key with delete access.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
          comment: z.string().describe('Comment id to delete'),
        },
        annotations: { destructiveHint: true },
      },
      (dto) =>
        run<McpDeletedCommentResponseDto>(
          (actor) => gatedDelete(actor, Permission.COMMENT_WRITE, this.permissions, () => this.deleteComment.execute({ actor, dto })),
          (c) => `Deleted comment on ${c.issueShortId}`,
        ),
    );
  }

  private registerCreateBacklogItem(server: McpServer, run: Run): void {
    registerTool<McpCreateBacklogItemDto>(
      server,
      'create_backlog_item',
      {
        title: 'Add a backlog item',
        description:
          'Add an item to a product roadmap backlog (an opportunity or idea, not delivery work). ' +
          'Roadmap and column accept titles ("Now", "Next"). RICE inputs are scored 1–5 and default ' +
          'to 3. Omit `roadmap` when the workspace only has one. `assignee` sets who owns it.',
        inputSchema: {
          title: z.string().min(1),
          roadmap: z.string().optional().describe('Roadmap title or id'),
          description: z.string().optional().describe('Markdown, HTML or plain text — line breaks are kept; ![alt](url) embeds an uploaded image'),
          phase: z.string().optional().describe('Column key or label — Now / Next / Later'),
          status: z.nativeEnum(RoadmapItemStatus).optional(),
          difficulty: z.nativeEnum(RoadmapDifficulty).optional(),
          reach: z.number().min(1).max(5).optional(),
          impact: z.number().min(1).max(5).optional(),
          confidence: z.number().min(1).max(5).optional(),
          effort: z.number().min(1).max(5).optional(),
          startDate: z.string().optional().describe('YYYY-MM-DD'),
          endDate: z.string().optional().describe('YYYY-MM-DD'),
          assignee: z
            .string()
            .optional()
            .describe('Person name or email; several, comma-separated'),
          images: z
            .array(z.string())
            .optional()
            .describe('Image or video URLs from create_upload_url / upload_file — added to the description'),
        },
      },
      (dto) =>
        run<McpBacklogItemResponseDto>(
          (actor) => gated(actor, Permission.ROADMAP_WRITE, this.permissions, () => this.createBacklogItem.execute({ actor, dto })),
          (item) =>
            [
              `Added ${item.shortId} "${item.title}" to ${item.roadmapTitle} → ${item.phase}`,
              `RICE ${item.riceScore} · status ${item.status}`,
              this.url(item.link),
            ].join('\n'),
        ),
    );
  }

  private registerListBacklogItems(server: McpServer, run: Run): void {
    registerTool<McpListBacklogItemsDto>(
      server,
      'list_backlog_items',
      {
        title: 'List roadmap backlog items',
        description:
          'Browse the roadmap backlog — each item’s ref (RM-…), title, column, status and RICE score. ' +
          'Use it to pick an item to file a ticket under (create_issue `backlogItemId`) or to answer ' +
          '"what’s on the roadmap". Pass `roadmap` to one board, or omit it to list them all. ' +
          'No descriptions here — get_backlog_item reads one item in full. Every item comes back; ' +
          'a long backlog pages (`page`).',
        inputSchema: {
          roadmap: z.string().optional().describe('Roadmap title or id — omit to list every roadmap'),
          page: pageArg,
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpBacklogItemBriefDto[]>(
          (actor) => gatedRead(actor, this.permissions, [Permission.ROADMAP_READ], () => this.listBacklogItems.execute({ actor, dto })),
          (items) =>
            items.length
              ? pageOf(
                  `${items.length} backlog item(s):\n\n${items.map((i) => this.describeBacklogItem(i)).join('\n\n')}`,
                  'list_backlog_items',
                  dto.page,
                )
              : 'No backlog items.',
        ),
    );
  }

  private registerGetBacklogItem(server: McpServer, run: Run): void {
    registerTool<McpGetBacklogItemDto>(
      server,
      'get_backlog_item',
      {
        title: 'Read a roadmap backlog item',
        description:
          'Read one roadmap backlog item in full by its ref (RM-12) or id — description, column, ' +
          'status, RICE inputs, dates, assignees, OKR, EVERY task/bug filed under it and EVERY ' +
          'comment in full. The description comes back as the HTML the item page renders. Nothing ' +
          'is truncated — a long item pages (`page`). Call this before update_backlog_item so you ' +
          'edit from the current text.',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
          page: pageArg,
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpBacklogItemDetailDto>(
          (actor) => gatedRead(actor, this.permissions, [Permission.ROADMAP_READ], () => this.getBacklogItem.execute({ actor, dto })),
          (item) => pageOf(this.describeBacklogItemDetail(item), 'get_backlog_item', dto.page),
        ),
    );
  }

  private registerUpdateBacklogItem(server: McpServer, run: Run): void {
    registerTool<McpUpdateBacklogItemDto>(
      server,
      'update_backlog_item',
      {
        title: 'Update a roadmap backlog item',
        description:
          'Patch a roadmap backlog item — only the fields you pass change. `description` REPLACES the ' +
          'body (read it with get_backlog_item first to keep what is there); Markdown is converted ' +
          'and line breaks are kept, so this is also how to reformat an item whose text ran ' +
          'together. `images` are appended to the description. `phase` moves the item between ' +
          'its roadmap’s columns (key or label); it cannot change roadmap. `assignee` REPLACES ' +
          'the whole set of owners — include the current ones to keep them; "" clears.',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
          title: z.string().min(1).optional(),
          description: z
            .string()
            .optional()
            .describe(
              'Markdown, HTML or plain text — REPLACES the description; line breaks are kept and ' +
                '![alt](url) embeds an uploaded image',
            ),
          images: z
            .array(z.string())
            .optional()
            .describe('Image or video URLs from create_upload_url / upload_file — appended to the description'),
          phase: z.string().optional().describe('Column key or label — Now / Next / Later'),
          status: z.nativeEnum(RoadmapItemStatus).optional(),
          difficulty: z.nativeEnum(RoadmapDifficulty).optional(),
          reach: z.number().min(1).max(5).optional(),
          impact: z.number().min(1).max(5).optional(),
          confidence: z.number().min(1).max(5).optional(),
          effort: z.number().min(1).max(5).optional(),
          startDate: z.string().optional().describe("YYYY-MM-DD; '' clears"),
          endDate: z.string().optional().describe("YYYY-MM-DD; '' clears"),
          assignee: z
            .string()
            .optional()
            .describe('Names/emails, comma-separated — REPLACES the whole set; "" unassigns everyone'),
        },
      },
      (dto) =>
        run<McpBacklogItemDetailDto>(
          (actor) => gated(actor, Permission.ROADMAP_WRITE, this.permissions, () => this.updateBacklogItem.execute({ actor, dto })),
          (item) =>
            `Updated ${item.shortId} (${item.changed})\n\n${this.describeBacklogItemDetail(item, false)}`,
        ),
    );
  }

  private registerDeleteBacklogItem(server: McpServer, run: Run): void {
    registerTool<McpDeleteBacklogItemDto>(
      server,
      'delete_backlog_item',
      {
        title: 'Delete a roadmap backlog item',
        description:
          'Permanently delete a roadmap backlog item by ref (RM-12) or id. This cannot be undone. ' +
          'It is REFUSED while tasks/bugs are still filed under it — the reply lists them so you can ' +
          'unlink them (update_issue with backlogItem "") or delete them first. Requires a key with ' +
          'delete access.',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
        },
        annotations: { destructiveHint: true },
      },
      (dto) =>
        run<McpDeletedBacklogItemDto>(
          (actor) => gatedDelete(actor, Permission.ROADMAP_WRITE, this.permissions, () => this.deleteBacklogItem.execute({ actor, dto })),
          (item) => `Deleted ${item.shortId || item.id} — ${item.title} (from ${item.roadmapTitle})`,
        ),
    );
  }

  private registerListBacklogItemComments(server: McpServer, run: Run): void {
    registerTool<McpListBacklogItemCommentsDto>(
      server,
      'list_backlog_item_comments',
      {
        title: 'List a backlog item’s comments',
        description:
          'Read the full comment thread on a roadmap backlog item (RM-12). Each comment shows its id ' +
          '(pass it to update/delete_backlog_item_comment), the author, the date and the whole body ' +
          'with its images/videos as URLs; replies are indented under their root. Every comment ' +
          'comes back — a long thread pages (`page`).',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
          page: pageArg,
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpCommentDto[]>(
          (actor) => gatedRead(actor, this.permissions, [Permission.ROADMAP_READ], () => this.listBacklogItemComments.execute({ actor, dto })),
          (comments) =>
            comments.length
              ? pageOf(
                  `${comments.length} comment(s):\n\n${this.describeComments(comments)}`,
                  'list_backlog_item_comments',
                  dto.page,
                )
              : 'No comments yet.',
        ),
    );
  }

  private registerAddBacklogItemComment(server: McpServer, run: Run): void {
    registerTool<McpAddBacklogItemCommentDto>(
      server,
      'add_backlog_item_comment',
      {
        title: 'Comment on a backlog item',
        description:
          'Post a comment on a roadmap backlog item (RM-12) — the same thread its item page shows. ' +
          'Set `replyTo` to a comment id to reply. `mentions` takes people by name or email; they ' +
          'are pinged, so write the @name in the body AND list them here.',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
          body: z
            .string()
            .min(1)
            .describe('Comment text — Markdown, HTML or plain text. ```code``` and **bold** render, line breaks are kept.'),
          replyTo: z.string().optional().describe('Comment id to reply to'),
          mentions: z
            .array(z.string())
            .optional()
            .describe('People to notify, by name or email'),
          images: z
            .array(z.string())
            .optional()
            .describe('Image or video URLs from create_upload_url / upload_file, shown under the comment'),
        },
      },
      (dto) =>
        run<McpBacklogItemCommentResultDto>(
          (actor) => gated(actor, Permission.COMMENT_WRITE, this.permissions, () => this.addBacklogItemComment.execute({ actor, dto })),
          (c) => `Commented on ${c.itemShortId} [${c.id}]\n\n${this.url(c.link)}`,
        ),
    );
  }

  private registerUpdateBacklogItemComment(server: McpServer, run: Run): void {
    registerTool<McpUpdateBacklogItemCommentDto>(
      server,
      'update_backlog_item_comment',
      {
        title: 'Edit a backlog item comment',
        description:
          'Edit a comment on a roadmap backlog item by its id (from list_backlog_item_comments or ' +
          'get_backlog_item). Only its author, or an admin/product key owner, may edit it. ' +
          '`mentions` and `images` REPLACE their sets; omit them to leave them unchanged.',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
          comment: z.string().describe('Comment id to edit'),
          body: z.string().optional().describe('New body — Markdown, HTML or plain text; line breaks are kept'),
          mentions: z
            .array(z.string())
            .optional()
            .describe('Names/emails — REPLACES the mention set ([] clears)'),
          images: z
            .array(z.string())
            .optional()
            .describe('Image/video URLs — REPLACES the comment’s media ([] clears)'),
        },
      },
      (dto) =>
        run<McpBacklogItemCommentResultDto>(
          (actor) => gated(actor, Permission.COMMENT_WRITE, this.permissions, () => this.updateBacklogItemComment.execute({ actor, dto })),
          (c) => `Updated comment on ${c.itemShortId}\n\n${this.url(c.link)}`,
        ),
    );
  }

  private registerDeleteBacklogItemComment(server: McpServer, run: Run): void {
    registerTool<McpDeleteBacklogItemCommentDto>(
      server,
      'delete_backlog_item_comment',
      {
        title: 'Delete a backlog item comment',
        description:
          'Permanently delete a comment on a roadmap backlog item by its id. This cannot be undone. ' +
          'Only its author, or an admin/product key owner, may delete it. Requires a key with ' +
          'delete access.',
        inputSchema: {
          item: z.string().describe('Backlog item ref, e.g. RM-12, or id'),
          comment: z.string().describe('Comment id to delete'),
        },
        annotations: { destructiveHint: true },
      },
      (dto) =>
        run<McpDeletedBacklogItemCommentDto>(
          (actor) =>
            gatedDelete(actor, Permission.COMMENT_WRITE, this.permissions, () =>
              this.deleteBacklogItemComment.execute({ actor, dto }),
            ),
          (c) => `Deleted comment on ${c.itemShortId}`,
        ),
    );
  }

  private registerCreateDoc(server: McpServer, run: Run): void {
    registerTool<McpCreateDocDto>(
      server,
      'create_doc',
      {
        title: 'Write a doc',
        description:
          'Write a document into the workspace — a PRD, discovery notes, a spec, a decision record. ' +
          'Use this for prose the team should read; work to be done belongs in create_issue or ' +
          'create_backlog_item. The doc opens on a first page holding the body you pass, and can ' +
          'include Mermaid diagrams — draw the flow rather than describing it in a paragraph.',
        inputSchema: {
          title: z.string().min(1).describe('Doc title, e.g. "Discovery — Ads Connect"'),
          content: z
            .string()
            .optional()
            .describe(
              'The page body. HTML is stored as-is — <h2>, <p>, <ul>/<ol>, <pre>, <table>, <b>, ' +
                '<i>, <a>, <img> all survive into the editor. Markdown is accepted too and is ' +
                'converted to those tags. A ```mermaid fence becomes a diagram block: any Mermaid ' +
                'syntax works (flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, gantt, ' +
                'journey) and it is drawn on the page while staying editable as text.',
            ),
          tags: z
            .array(z.string())
            .optional()
            .describe('Free-text tags the docs hub filters on, e.g. ["discovery", "q3"]'),
        },
      },
      (dto) =>
        run<McpDocResponseDto>(
          (actor) => gated(actor, Permission.DOC_WRITE, this.permissions, () => this.createDoc.execute({ actor, dto })),
          (doc) =>
            [
              `Created doc "${doc.title}"${doc.tags.length ? ` · ${doc.tags.join(', ')}` : ''}`,
              this.url(doc.link),
            ].join('\n'),
        ),
    );
  }

  private registerUpdateDoc(server: McpServer, run: Run): void {
    registerTool<McpUpdateDocDto>(
      server,
      'update_doc',
      {
        title: 'Edit an existing doc',
        description:
          'Edit a doc that already exists (create_doc makes a new one). Address it by ref (DOC-…) ' +
          'or id. `title` renames it and `tags` REPLACE its whole tag list. `content` REPLACES the ' +
          'ENTIRE body of one page — whatever you send becomes the page; to keep existing text, ' +
          'images or Mermaid diagrams, read them first (the doc in the app) and include them, or ' +
          'they are gone. The page edited is `page` (a page id) or, when omitted, the doc’s first ' +
          'page. To ADD a page rather than overwrite one, use `appendPage` instead of `content`. ' +
          'Body accepts HTML, Markdown or a ```mermaid fence, converted like create_doc.',
        inputSchema: {
          doc: z.string().describe('Doc ref (DOC-…) or id'),
          title: z.string().max(160).optional().describe('Rename the doc'),
          tags: z.array(z.string()).optional().describe('REPLACES the whole tag list'),
          page: z
            .string()
            .optional()
            .describe('Id of the page to edit; omit to edit the doc’s first page'),
          content: z
            .string()
            .optional()
            .describe(
              'New page body — REPLACES the whole body. HTML is stored as-is; Markdown and a ' +
                '```mermaid fence are converted. Include any existing content you want to keep.',
            ),
          appendPage: z
            .object({
              title: z.string().min(1).max(300).describe('Title for the new page'),
              content: z.string().optional().describe('Body — HTML, Markdown or a ```mermaid fence'),
            })
            .optional()
            .describe('Add a NEW page to the doc instead of editing one'),
        },
      },
      (dto) =>
        run<McpUpdatedDocResponseDto>(
          (actor) => gated(actor, Permission.DOC_WRITE, this.permissions, () => this.updateDoc.execute({ actor, dto })),
          (doc) =>
            [
              `Updated doc "${doc.title}"${doc.changed ? ` — ${doc.changed}` : ''}` +
                `${doc.tags.length ? ` · ${doc.tags.join(', ')}` : ''}`,
              this.url(doc.link),
            ].join('\n'),
        ),
    );
  }

  private registerLinkIssues(server: McpServer, run: Run): void {
    registerTool<McpLinkIssuesDto>(
      server,
      'link_issues',
      {
        title: 'Link two issues',
        description:
          'Create a typed relation between two issues by their refs — "ENG-14 blocks ENG-19", ' +
          '"QC-8 duplicate-of QC-3" (refs carry the owning team’s prefix, so they differ per team). ' +
          '`type` accepts blocks, blocked-by, related-to or duplicate-of; the relation reads from ' +
          '`from` to `to`. An unknown type comes back with the valid choices. These are peer ' +
          'relations only — to nest one issue under another use update_issue with `parent` (an ' +
          'issue has exactly one parent). Use list_links to see or unlink existing relations.',
        inputSchema: {
          from: z.string().describe('Source issue ref (e.g. ENG-14) or id'),
          to: z.string().describe('Target issue ref (e.g. ENG-19) or id'),
          type: z.string().describe('blocks · blocked-by · related-to · duplicate-of'),
        },
      },
      (dto) =>
        run<McpLinkResultDto>(
          (actor) => gated(actor, Permission.ISSUELINK_WRITE, this.permissions, () => this.linkIssues.execute({ actor, dto })),
          (l) => `Linked ${l.fromShortId} ${l.relationType} ${l.toShortId}`,
        ),
    );
  }

  private registerListLinks(server: McpServer, run: Run): void {
    registerTool<McpListLinksDto>(
      server,
      'list_links',
      {
        title: 'List an issue’s relations',
        description:
          'Read the relations on a task or bug by its ref ("ENG-14") or id — each line shows the ' +
          'relation, the linked issue’s ref, title and status, and the link id (pass it to ' +
          'unlink_issues to remove the relation). Relations read from the asked-about issue’s side.',
        inputSchema: {
          issue: z.string().describe('Issue ref — the owning team’s prefix and number, e.g. ENG-14 or QC-8 — or id'),
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpIssueLinkDto[]>(
          (actor) => gatedRead(actor, this.permissions, [ISSUE_READS], () => this.listLinks.execute({ actor, dto })),
          (links) =>
            links.length
              ? `${links.length} relation(s):\n\n${links.map((l) => this.describeLink(l)).join('\n')}`
              : 'No relations.',
        ),
    );
  }

  private registerUnlinkIssues(server: McpServer, run: Run): void {
    registerTool<McpUnlinkIssuesDto>(
      server,
      'unlink_issues',
      {
        title: 'Remove a relation between issues',
        description:
          'Remove one relation by its link id (from list_links). This detaches the two issues; ' +
          'neither issue is deleted. It still needs a delete-access key: the relation is removed ' +
          'outright, with no history entry naming the two issues it joined, so it cannot be put ' +
          'back by anyone who did not already know it existed.',
        inputSchema: {
          link: z.string().describe('Link id (from list_links)'),
        },
        annotations: { destructiveHint: true },
      },
      (dto) =>
        run<McpUnlinkResultDto>(
          (actor) => gatedDelete(actor, Permission.ISSUELINK_WRITE, this.permissions, () => this.unlinkIssues.execute({ actor, dto })),
          () => 'Removed link',
        ),
    );
  }

  private registerListCycles(server: McpServer, run: Run): void {
    registerTool<McpListCyclesDto>(
      server,
      'list_cycles',
      {
        title: 'List a team’s sprints',
        description:
          'The sprint (cycle) history of one team, newest window first — number, name, dates, ' +
          'status (upcoming/active/completed), the sprint goal, and how much was planned vs ' +
          'finished. Call this to find a sprint before get_cycle_burndown, or to answer "what ' +
          'is the team working on this sprint". A team with cycles switched off says so rather ' +
          'than returning an empty list.',
        inputSchema: {
          team: z.string().describe('Team name or id — required'),
          limit: z.number().int().min(1).max(50).optional().describe('Default 10'),
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpCycleSummaryDto[]>(
          (actor) => gatedRead(actor, this.permissions, [Permission.CYCLE_READ, Permission.TEAM_READ], () => this.listCycles.execute({ actor, dto })),
          (cycles) =>
            cycles.length
              ? `${cycles.length} sprint(s):\n\n${cycles.map((c) => this.describeCycle(c)).join('\n\n')}`
              : 'No sprints yet.',
        ),
    );
  }

  private registerCycleBurndown(server: McpServer, run: Run): void {
    registerTool<McpCycleBurndownDto>(
      server,
      'get_cycle_burndown',
      {
        title: 'Read a sprint’s burn-up',
        description:
          'How one sprint actually went, day by day: scope vs started vs completed, plus the ' +
          'split by assignee, label and project. `cycle` takes a number ("3"), a name, an id, ' +
          'or one of "current" / "next" / "last" — "last" is the most recently finished sprint, ' +
          'which is what a retro or sprint review usually wants. Reported in the unit the team ' +
          'estimates in (story points, or issue count when the team does not point).',
        inputSchema: {
          team: z.string().describe('Team name or id'),
          cycle: z.string().describe('Sprint number, name, id, or current / next / last'),
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<CycleBurndownResponseDto>(
          (actor) => gatedRead(actor, this.permissions, [Permission.CYCLE_READ, Permission.TEAM_READ], () => this.cycleBurndown.execute({ actor, dto })),
          (b) => this.describeBurndown(b),
        ),
    );
  }

  private registerVelocity(server: McpServer, run: Run): void {
    registerTool<McpTeamVelocityDto>(
      server,
      'get_team_velocity',
      {
        title: 'Read a team’s velocity',
        description:
          'How much a team actually finishes per sprint, across its recent completed sprints — ' +
          'per-sprint committed vs delivered, plus the average and the range. Use it to answer ' +
          '"is the team slower than usual" or to size the next sprint. Only completed sprints ' +
          'count (a running one is not done yet). Reported in story points when the team points ' +
          'its work, otherwise in issue count.',
        inputSchema: {
          team: z.string().describe('Team name or id'),
          cycles: z
            .number()
            .int()
            .min(1)
            .max(24)
            .optional()
            .describe('How many recent completed sprints; default 6'),
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpVelocityResponseDto>(
          (actor) => gatedRead(actor, this.permissions, [Permission.CYCLE_READ, Permission.TEAM_READ], () => this.velocity.execute({ actor, dto })),
          (v) => this.describeVelocity(v),
        ),
    );
  }

  private registerBugStats(server: McpServer, run: Run): void {
    registerTool<McpBugStatsDto>(
      server,
      'get_bug_stats',
      {
        title: 'Bug distribution and flow',
        description:
          'Counts of bugs, grouped however you ask. `groupBy` is a SNAPSHOT — how the bugs ' +
          'matching your filter split across status, severity, assignee, team, label or project ' +
          '(default: status + severity). `trend` is FLOW — how many were opened vs closed each ' +
          'week or month, and whether the backlog is growing. Ask only for the dimensions you ' +
          'need; each one adds to the reply. `since`/`until` filter by when a bug was OPENED. ' +
          'Note: a bug reopened later loses its close date, so a past period’s "closed" count ' +
          'can change — say so if you quote these numbers in a report. Also: when `since`/`until` ' +
          'are set, `trend`\'s "closed" counts still only cover bugs that were OPENED inside that ' +
          'window, so a bug opened earlier and closed inside the window is missing from it.',
        inputSchema: {
          team: z.string().optional().describe('Bug team name or id; omit for the whole workspace'),
          since: z.string().optional().describe('YYYY-MM-DD — bugs opened on or after'),
          until: z.string().optional().describe('YYYY-MM-DD — bugs opened on or before'),
          groupBy: z
            .array(z.enum(['status', 'severity', 'assignee', 'team', 'label', 'project']))
            .optional()
            .describe('Snapshot dimensions; default ["status","severity"]'),
          trend: z.enum(['week', 'month']).optional().describe('Add opened/closed per bucket'),
        },
        annotations: { readOnlyHint: true },
      },
      (dto) =>
        run<McpBugStatsResponseDto>(
          (actor) => gatedRead(actor, this.permissions, bugStatsReads(dto.groupBy, dto.team), () => this.bugStats.execute({ actor, dto })),
          (s) => this.describeBugStats(s),
        ),
    );
  }

  /* ── Formatting ─────────────────────────────────────────────────────────── */

  private url(path: string): string {
    return `${this.appUrl}${path}`;
  }

  private describeIssueDetail(i: McpIssueDetailResponseDto): string {
    const head = [
      `${i.shortId} · ${i.title}`,
      `  ${i.kind} · ${i.teamName || 'no team'} · ${i.status}` +
        (i.assigneeNames.length ? ` · ${i.assigneeNames.join(', ')}` : '') +
        (i.severity ? ` · ${i.severity}` : '') +
        (i.estimate ? ` · ${i.estimate}pt` : ''),
      i.labelKeys.length ? `  labels: ${i.labelKeys.join(', ')}` : '',
      // Sits with the other identity lines, above the body: whether this issue
      // is part of something bigger changes how you read the description, so it
      // can't wait until after it.
      i.parentShortId ? `  parent: ${i.parentShortId} · ${i.parentTitle}` : '',
      i.description ? `\n${i.description}` : '',
    ].filter(Boolean);
    const subtasks = i.subtaskCount
      ? [
          '',
          `Subtasks (${i.subtaskCount}):`,
          ...i.subtasks.map((s) => `  ${s.shortId} · ${s.title} · ${s.status}`),
        ]
      : ['', 'No subtasks.'];
    // Listed with their URLs, because `update_issue.attachments` replaces the set
    // — this is the list a caller has to send back to keep what is already there.
    const attachments = i.attachments.length
      ? [
          '',
          `Attachments (${i.attachments.length}):`,
          ...i.attachments.map(
            (a) => `  ${a.name}${a.size ? ` · ${describeSize(a.size)}` : ''}\n    ${a.url}`,
          ),
        ]
      : [];
    const comments = i.commentCount
      ? [
          '',
          `Comments (${i.commentCount}):`,
          ...this.describeComments(i.comments).split('\n'),
        ]
      : ['', 'No comments.'];
    return [...head, ...subtasks, ...attachments, ...comments, '', `  ${this.url(i.link)}`].join(
      '\n',
    );
  }

  /** A comment thread as text — replies indented one level under their root.
   *  The whole body, every line of it indented, then the media under it. */
  private describeComments(comments: McpCommentDto[]): string {
    return comments
      .map((c) => {
        const indent = c.parentId ? '    ↳ ' : '  ';
        const pad = ' '.repeat(indent.length + 2);
        const when = c.createdAt ? new Date(c.createdAt).toISOString().slice(0, 10) : '';
        const lines = [
          ...(c.body ? c.body.split('\n') : []),
          ...c.images.map((url) => `[attached: ${url}]`),
        ];
        return [
          `${indent}[${c.id}] ${c.authorName}${when ? ` · ${when}` : ''}`,
          ...lines.map((line) => (line ? `${pad}${line}` : '')),
        ].join('\n');
      })
      .join('\n');
  }

  /** One page of search results, saying where it sits in the whole match. */
  private describeSearch(r: McpIssueSearchResultDto, limit: number): string {
    if (!r.total) return 'No matching issues.';
    if (!r.issues.length) {
      return `There is no page ${r.page} — ${r.total} issue(s) match, ${r.pageCount} page(s).`;
    }
    const from = (r.page - 1) * limit + 1;
    const to = from + r.issues.length - 1;
    const where =
      r.pageCount > 1
        ? `Issues ${from}–${to} of ${r.total} (page ${r.page} of ${r.pageCount})`
        : `${r.total} issue(s)`;
    const more =
      r.page < r.pageCount ? `\n\n— More: call search_issues again with page: ${r.page + 1}. —` : '';
    return `${where}:\n\n${r.issues.map((i) => this.describeIssue(i)).join('\n\n')}${more}`;
  }

  private describeIssue(i: McpIssueResponseDto): string {
    return [
      `${i.shortId} · ${i.title}`,
      `  ${i.kind} · ${i.teamName || 'no team'} · ${i.status}` +
        (i.assigneeNames.length ? ` · ${i.assigneeNames.join(', ')}` : '') +
        (i.severity ? ` · ${i.severity}` : ''),
      `  ${this.url(i.link)}`,
    ].join('\n');
  }

  private describeBacklogItem(i: McpBacklogItemBriefDto): string {
    return [
      `${i.shortId} · ${i.title}`,
      `  ${i.roadmapTitle} → ${i.phase} · ${i.status} · RICE ${i.riceScore}`,
      `  ${this.url(i.link)}`,
    ].join('\n');
  }

  /** `related` = false for a write's echo, which never loads tickets or comments —
   *  printing "No tickets" there would state something that was never checked. */
  private describeBacklogItemDetail(i: McpBacklogItemDetailDto, related = true): string {
    const facts = [
      `${i.shortId} · ${i.title}`,
      `  ${i.roadmapTitle} → ${i.phaseLabel} · ${i.status} · ${i.difficulty}`,
      `  RICE ${i.riceScore} (reach ${i.reach} · impact ${i.impact} · confidence ` +
        `${i.confidence} · effort ${i.effort})`,
      i.startDate || i.endDate ? `  dates: ${i.startDate || '?'} → ${i.endDate || '?'}` : '',
      i.assigneeNames.length ? `  assignees: ${i.assigneeNames.join(', ')}` : '',
      i.okrLabel ? `  OKR: ${i.okrLabel}` : '',
      i.createdByName ? `  added by ${i.createdByName}` : '',
    ].filter(Boolean);
    const tickets = i.tickets.length
      ? [
          '',
          `Tickets filed under it (${i.tickets.length}):`,
          ...i.tickets.map(
            (t) =>
              `  ${t.shortId} · ${t.title} · ${t.kind} · ${t.teamName || 'no team'} · ${t.status}` +
              (t.assigneeNames.length ? ` · ${t.assigneeNames.join(', ')}` : ''),
          ),
        ]
      : ['', 'No tickets filed under it.'];
    const comments = i.comments.length
      ? ['', `Comments (${i.comments.length}):`, ...this.describeComments(i.comments).split('\n')]
      : ['', 'No comments.'];
    return [
      ...facts,
      '',
      i.description || 'No description.',
      ...(related ? [...tickets, ...comments] : []),
      '',
      `  ${this.url(i.link)}`,
    ].join('\n');
  }

  private describeCycle(c: McpCycleSummaryDto): string {
    const label = c.name || `Cycle ${c.number}`;
    // Điểm chỉ có nghĩa khi team thật sự chấm điểm — scopePoints 0 thì báo theo
    // số việc, đừng in "0 pts" như thể team không làm gì.
    const unit =
      c.scopePoints > 0
        ? `${c.completedPoints}/${c.scopePoints} pts`
        : `${c.completedCount}/${c.scopeCount} issues`;
    return [
      `${label} · ${c.status}`,
      `  ${c.startDate} → ${c.endDate} · ${unit}`,
      c.goal ? `  goal: ${c.goal}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** Số lượng mốc cuối của burn-up in ra — cả sprint theo ngày là quá dài cho một
   *  câu trả lời, và mấy ngày cuối mới là phần nói lên sprint có kịp không. */
  private static readonly BURNDOWN_TAIL = 10;

  private describeBurndown(b: CycleBurndownResponseDto): string {
    const points = b.unit === 'points';
    const n = (count: number, pts: number) => (points ? `${pts} pts` : `${count}`);
    const tail = b.series.slice(-McpServerFactory.BURNDOWN_TAIL);
    const head = [
      `Sprint ${b.number} · ${b.status} · ${b.startDate} → ${b.endDate}`,
      `  scope ${n(b.scopeCount, b.scopePoints)} · started ${n(b.startedCount, b.startedPoints)} · done ${n(b.completedCount, b.completedPoints)}`,
      `  measured in ${b.unit}`,
    ];
    const series = tail.length
      ? [
          '',
          b.series.length > tail.length
            ? `Daily (last ${tail.length} of ${b.series.length} days):`
            : `Daily (${tail.length} days):`,
          ...tail.map(
            (d) =>
              `  ${d.date} · scope ${points ? d.scopePoints : d.scopeCount}` +
              ` · done ${points ? d.completedPoints : d.completedCount}`,
          ),
        ]
      : ['', 'No daily data.'];
    const group = (title: string, rows: CycleBurndownGroupDto[]) =>
      rows.length
        ? [
            '',
            `${title}:`,
            ...rows.map(
              (g) =>
                `  ${g.label || '(none)'} · ${n(g.count, g.points)} planned` +
                ` · ${n(g.completedCount, g.completedPoints)} done`,
            ),
          ]
        : [];
    return [
      ...head,
      ...series,
      ...group('By assignee', b.assignees),
      ...group('By label', b.labels),
      ...group('By project', b.projects),
    ].join('\n');
  }

  private describeVelocity(v: McpVelocityResponseDto): string {
    const u = v.unit === 'points' ? 'pts' : 'issues';
    const rows = v.sprints.map((s) => {
      const label = s.name || `Cycle ${s.number}`;
      const [did, planned] =
        v.unit === 'points' ? [s.completedPoints, s.scopePoints] : [s.completedCount, s.scopeCount];
      return `  ${label} (${s.endDate}) · ${did}/${planned} ${u}`;
    });
    const warn = v.unpointedSprints.length
      ? [
          '',
          `Note: sprint(s) ${v.unpointedSprints.join(', ')} carry no story points, so they count ` +
            `as 0 and pull the average down.`,
        ]
      : [];
    return [
      `${v.teamName} · average ${v.average} ${u} over ${v.sprintsCounted} sprint(s) · range ${v.min}–${v.max}`,
      '',
      ...rows,
      ...warn,
    ].join('\n');
  }

  private describeBugStats(s: McpBugStatsResponseDto): string {
    const dateFilter = s.since && s.until
      ? `opened ${s.since} → ${s.until}`
      : s.since
        ? `opened on or after ${s.since}`
        : s.until
          ? `opened on or before ${s.until}`
          : '';
    const scope = [s.teamName || 'whole workspace', dateFilter].filter(Boolean).join(' · ');
    const out = [`${s.total} bug(s) · ${scope}`];

    for (const d of s.dimensions) {
      out.push('', `By ${d.dimension}:`);
      for (const b of d.buckets) out.push(`  ${b.label} · ${b.count}`);
      if (d.hiddenBuckets) {
        out.push(`  … and ${d.hiddenBuckets} more (${d.hiddenBugs} bugs)`);
      }
      // Không có dòng này, người đọc cộng cột lại rồi thắc mắc sao không ra tổng.
      if (d.countsAssignments) {
        out.push(`  (counts assignments — a bug with two ${d.dimension}s appears twice)`);
      }
    }

    if (s.trend.length) {
      const trendRange = s.trendSince && `${s.trendSince} → ${s.trendUntil}`;
      out.push('', `Opened vs closed per ${s.trendUnit}${trendRange ? ` (${trendRange})` : ''}:`);
      for (const t of s.trend) {
        const sign = t.net > 0 ? `+${t.net}` : String(t.net);
        out.push(`  ${t.bucket} · opened ${t.opened} · closed ${t.closed} · net ${sign}`);
      }
      out.push('  (net > 0 means the backlog grew that period)');
    }

    return out.join('\n');
  }

  private describeLink(l: McpIssueLinkDto): string {
    return `  ${l.relationType} · ${l.targetShortId} · ${l.targetTitle} · ${l.targetStatus} · [${l.id}]`;
  }

  private describeWorkspace(ctx: McpContextResponseDto): string {
    const restricted = (permission: string): string =>
      `- (not shown — this key's owner does not have "${permission}", which this list requires. `
      + 'Ask a workspace admin to grant it.)';
    const teams = ctx.teams
      .map(
        (t) =>
          `- ${t.name} (${t.issueType}${t.isDefault ? ', default' : ''}) — statuses: ` +
          t.statuses.map((s) => s.key).join(', '),
      )
      .join('\n');
    const roadmaps = ctx.roadmaps.length
      ? ctx.roadmaps
          .map(
            (r) =>
              `- ${r.title} (${r.itemCount} item${r.itemCount === 1 ? '' : 's'}) — columns: ` +
              r.columns.map((c) => c.key).join(', '),
          )
          .join('\n')
      : '- (none yet)';
    const people = ctx.people.map((p) => `- ${p.name} <${p.email}>`).join('\n');
    return [
      `Acting as ${ctx.userName}${ctx.userEmail ? ` <${ctx.userEmail}>` : ''} via API key "${ctx.keyName}".`,
      '',
      'Teams:',
      ctx.teamsRestricted ? restricted('team.read') : teams || '- (none)',
      '',
      'Roadmaps:',
      ctx.roadmapsRestricted ? restricted('roadmap.read') : roadmaps,
      '',
      'People:',
      ctx.peopleRestricted ? restricted('user.read') : people || '- (none)',
    ].join('\n');
  }
}

/* ── Registration ─────────────────────────────────────────────────────────── */

interface ToolConfig {
  title: string;
  description: string;
  /** Zod shape — the SDK turns it into the JSON Schema the client is shown. */
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** One person as `list_members` prints them. Note lines are indented so a
 *  multi-line note can't be mistaken for the next person. */
function describeMember(m: McpMemberDto): string {
  const areas = m.expertise.length ? m.expertise.join(', ') : '(none set)';
  const note = m.profileNote ? `\n  Note: ${m.profileNote.replace(/\r?\n/g, '\n    ')}` : '';
  return `- ${m.name} <${m.email}> [${m.role}]\n  Areas: ${areas}${note}`;
}

/** A byte count as a person reads it — "412 KB", "3.1 MB". */
function describeSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The un-generic shape of `McpServer.registerTool`, see below. */
type LooseRegister = (
  name: string,
  config: ToolConfig,
  handler: (args: unknown) => Promise<ToolResult>,
) => unknown;

/**
 * `registerTool`, with its argument inference switched off.
 *
 * The SDK derives a tool's argument type from its Zod shape through a v3/v4
 * compatibility layer, and that inference exceeds TypeScript's instantiation
 * depth in this project — Zod's types assume `strict`, and the backend compiles
 * with `strictNullChecks: false`. The schema still does its whole job at runtime
 * (it is what the client is shown, and what the SDK validates a call against);
 * only the compile-time inference is dropped, and each tool declares its input
 * type explicitly instead — the DTO its use-case already takes.
 */
function registerTool<TArgs = void>(
  server: McpServer,
  name: string,
  config: ToolConfig,
  handler: (args: TArgs) => Promise<ToolResult>,
): void {
  (server.registerTool as unknown as LooseRegister)(
    name,
    config,
    handler as (args: unknown) => Promise<ToolResult>,
  );
}
