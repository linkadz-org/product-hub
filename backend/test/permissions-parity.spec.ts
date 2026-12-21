/**
 * Gate 1 — the exhaustive, Mongo-free, HTTP-free seed-parity test.
 *
 * For every route the running application actually registers, and for each
 * of the five seeded roles, this asserts that the *new* permission decision
 * (current route metadata + `DEFAULT_ROLES`) reproduces the *audited legacy*
 * decision (the `@Roles(...)` this route carried before the migration).
 *
 * **`EXPECTED_VERDICTS` below is not derived from today's code.** It was
 * produced by checking out every controller as it stood at `e162e97` (the
 * branch point for this plan, `git show e162e97:backend/src/presentation/...`)
 * and reading its `@Roles`/`@Public` decorators (class-level decorators
 * apply to a method unless that method overrides them — the same
 * `getAllAndOverride` precedence `RolesGuard`/`PermissionGuard` use) with the
 * TypeScript compiler API, then matching each `(controller class, method
 * name)` pair to the live route it produces via `enumerateRoutes` (the same
 * enumeration `reportRouteAccessGaps` uses at boot). A route with no
 * `@Roles` before is recorded as "ungated" → all five roles allowed, per the
 * plan's own rule. `RolesController` (`/v1/roles`) is new in this plan — it
 * has no pre-change behaviour to audit, so its four rows instead encode the
 * intended design (`@Requires(Permission.SETTINGS_MANAGE)`, which only the
 * seeded `admin` role holds) and are marked `(new)` in their trailing
 * comment.
 *
 * The *actual* verdict is computed at test run time by `decideVerdict`,
 * which mirrors `PermissionGuard.canActivate`'s decision order (`@Public` →
 * `@Requires` → `@AuthenticatedOnly` → default-DENY) for
 * an authenticated caller of a given role. It is driven by the live route
 * metadata read via `enumerateRoutes` off a fully compiled `AppModule` and
 * by `DEFAULT_ROLES`'s permission sets — so if a controller's `@Requires`
 * changes, or a seed set in `default-roles.ts` changes, the *actual* side
 * moves while `EXPECTED_VERDICTS` (frozen from the git audit) does not, and
 * a real behaviour change fails this test. (Verified directly: see the
 * self-review note in the Task 16 report for the seed-perturbation
 * experiment that proves this is not vacuous.)
 *
 * No database, no HTTP server: the app is compiled with its real Mongoose
 * connection provider swapped for a `mongoose.createConnection()` that never
 * opens a socket (`.model()` registration works regardless of connection
 * state, and nothing here issues a query), and routes are read straight off
 * Nest's DI container rather than dispatched over HTTP. Gate 2
 * (`permissions-parity.e2e-spec.ts`) is what proves the real guard + real
 * Mongo + real HTTP stack agrees with this table, for a representative
 * subset of routes.
 */
// Point the app at a URI string only — no MongoDB is ever contacted. The
// Mongoose root connection is overridden below with a disconnected
// `mongoose.createConnection()`, which supports `.model(name, schema)`
// registration without opening a socket. Nothing in this spec issues a
// database query or an HTTP request.
process.env.MONGODB_URI = 'mongodb://unused:unused@127.0.0.1:1/unused?authSource=admin';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-test-secret';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import mongoose from 'mongoose';
import { Permission } from '@core/interfaces';
import { AppModule } from '../src/app.module';
import { enumerateRoutes, RouteAccess } from '../src/shared/bootstrap/assert-route-access';
import { DEFAULT_ROLES } from '@application/roles/domain/default-roles';

type Verdict = 'allow' | 'deny';
type RoleKey = 'admin' | 'product' | 'tester' | 'developer' | 'guest';
interface Row {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  path: string;
  expect: Record<RoleKey, Verdict>;
}

const ROLE_KEYS: RoleKey[] = ['admin', 'product', 'tester', 'developer', 'guest'];

// Generated from an audit of the pre-change codebase at e162e97 (the branch
// point for this plan) cross-referenced against the live route table produced
// by `enumerateRoutes`. One row per route the application actually registers
// (199 at time of writing). Do NOT regenerate this from current decorators —
// the whole point is that it is independent of them. See the file header for
// how it was produced.
export const EXPECTED_VERDICTS: Row[] = [
  { method: 'get', path: '/v1/activity', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ActivityLogController.list (ungated)
  { method: 'get', path: '/v1/api-keys', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'allow', guest: 'deny' } }, // ApiKeysController.list (admin,developer,product)
  { method: 'post', path: '/v1/api-keys', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'allow', guest: 'deny' } }, // ApiKeysController.create (admin,developer,product)
  { method: 'delete', path: '/v1/api-keys/:id', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'allow', guest: 'deny' } }, // ApiKeysController.remove (admin,developer,product)
  { method: 'post', path: '/v1/auth/login', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AuthController.login (public)
  { method: 'get', path: '/v1/auth/me', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AuthController.me (ungated)
  { method: 'post', path: '/v1/auth/logout', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AuthController.logout (public — only clears the file cookie)
  { method: 'post', path: '/v1/auth/register', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AuthController.register (public)
  { method: 'get', path: '/v1/code-links', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // CodeLinksController.list (ungated)
  { method: 'delete', path: '/v1/code-links/github', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // CodeLinksController.disconnectGitHub (admin)
  { method: 'get', path: '/v1/code-links/github', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // CodeLinksController.github (admin)
  { method: 'post', path: '/v1/code-links/github/connect', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // CodeLinksController.connectGitHub (admin)
  { method: 'get', path: '/v1/docs', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.list (ungated)
  { method: 'post', path: '/v1/docs', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.create (admin,product,tester)
  { method: 'get', path: '/v1/docs/:docId/comment-counts', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocActivityController.counts (ungated)
  { method: 'get', path: '/v1/docs/:docId/pages/:pageId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocActivityController.list (ungated)
  { method: 'post', path: '/v1/docs/:docId/pages/:pageId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // DocActivityController.create (admin,developer,product,tester)
  { method: 'delete', path: '/v1/docs/:docId/pages/:pageId/comments/:commentId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // DocActivityController.remove (admin,developer,product,tester)
  { method: 'patch', path: '/v1/docs/:docId/pages/:pageId/comments/:commentId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // DocActivityController.update (admin,developer,product,tester)
  { method: 'post', path: '/v1/docs/:docId/pages/:pageId/comments/:commentId/resolve', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // DocActivityController.resolve (admin,developer,product,tester)
  { method: 'delete', path: '/v1/docs/:id', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // DocsController.remove (admin,product)
  { method: 'get', path: '/v1/docs/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.findOne (ungated)
  { method: 'patch', path: '/v1/docs/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.update (admin,product,tester)
  { method: 'post', path: '/v1/docs/:id/duplicate', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.duplicate (admin,product,tester)
  { method: 'post', path: '/v1/docs/:id/pages', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.addPage (admin,product,tester)
  { method: 'put', path: '/v1/docs/:id/pages', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.movePages (admin,product,tester)
  { method: 'delete', path: '/v1/docs/:id/pages/:pageId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.removePage (admin,product,tester)
  { method: 'get', path: '/v1/docs/:id/pages/:pageId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.page (ungated)
  { method: 'patch', path: '/v1/docs/:id/pages/:pageId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.editPage (admin,product,tester)
  { method: 'get', path: '/v1/docs/:id/pages/:pageId/pdf', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.pagePdf (ungated)
  { method: 'get', path: '/v1/docs/:id/pages/:pageId/versions', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.versions (ungated)
  { method: 'post', path: '/v1/docs/:id/pages/:pageId/versions', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.saveVersion (admin,product,tester)
  { method: 'get', path: '/v1/docs/:id/pages/:pageId/versions/:versionId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.version (ungated)
  { method: 'post', path: '/v1/docs/:id/pages/:pageId/versions/:versionId/restore', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // DocsController.restoreVersion (admin,product,tester)
  { method: 'post', path: '/v1/docs/:id/share', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // DocsController.share (admin,product)
  { method: 'get', path: '/v1/docs/links', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // DocsController.linked (ungated)
  { method: 'get', path: '/v1/favourites', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // FavouritesController.list (ungated)
  { method: 'post', path: '/v1/favourites', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // FavouritesController.add (ungated)
  { method: 'delete', path: '/v1/favourites/:kind/:refId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // FavouritesController.remove (ungated)
  { method: 'get', path: '/v1/health', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // HealthController.check (public)
  { method: 'get', path: '/v1/inbox', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // InboxController.inbox (ungated)
  { method: 'post', path: '/v1/inbox/read', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // InboxController.read (ungated)
  { method: 'post', path: '/v1/inbox/seen', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // InboxController.seen (ungated)
  { method: 'post', path: '/v1/integrations/github/webhook/:token', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // GitHubWebhookController.receive (public)
  { method: 'get', path: '/v1/issue-links', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssueLinksController.list (ungated)
  { method: 'post', path: '/v1/issue-links', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssueLinksController.create (ungated)
  { method: 'delete', path: '/v1/issue-links/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssueLinksController.remove (ungated)
  { method: 'get', path: '/v1/issues', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssuesController.list (ungated)
  // Arrived from main after this table was frozen, with no access declaration —
  // i.e. open to every signed-in role. Gated on issue.read.bug, which all five
  // seeded roles hold, so no seeded role's verdict changes.
  { method: 'get', path: '/v1/issues/stability', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssuesController.stability (ungated on main)
  { method: 'post', path: '/v1/issues', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssuesController.create (admin,developer,product,tester)
  { method: 'delete', path: '/v1/issues/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssuesController.remove (admin,developer,product,tester)
  { method: 'get', path: '/v1/issues/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssuesController.findOne (ungated)
  { method: 'patch', path: '/v1/issues/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssuesController.update (admin,developer,product,tester)
  { method: 'patch', path: '/v1/issues/:id/status', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssuesController.changeStatus (admin,developer,product,tester)
  { method: 'get', path: '/v1/issues/:issueId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // IssueActivityController.list (ungated)
  { method: 'post', path: '/v1/issues/:issueId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssueActivityController.create (admin,developer,product,tester)
  { method: 'delete', path: '/v1/issues/:issueId/comments/:commentId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssueActivityController.remove (admin,developer,product,tester)
  { method: 'patch', path: '/v1/issues/:issueId/comments/:commentId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // IssueActivityController.update (admin,developer,product,tester)
  { method: 'delete', path: '/v1/mcp', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpHttpController.handleDelete (public)
  { method: 'get', path: '/v1/mcp', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpHttpController.handleGet (public)
  { method: 'post', path: '/v1/mcp', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpHttpController.handlePost (public)
  { method: 'get', path: '/v1/mcp/backlog-items', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.backlogItems (public)
  { method: 'get', path: '/v1/mcp/members', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.members (public) (new)
  { method: 'patch', path: '/v1/mcp/members/:person', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.editMember (public) (new)
  { method: 'post', path: '/v1/mcp/backlog-items', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.addBacklogItem (public)
  { method: 'delete', path: '/v1/mcp/backlog-items/:item', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.removeBacklogItem (public)
  { method: 'get', path: '/v1/mcp/backlog-items/:item', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.backlogItem (public)
  { method: 'patch', path: '/v1/mcp/backlog-items/:item', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.updateBacklogItemRoute (public)
  { method: 'get', path: '/v1/mcp/backlog-items/:item/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.backlogItemComments (public)
  { method: 'post', path: '/v1/mcp/backlog-items/:item/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.commentOnBacklogItem (public)
  { method: 'delete', path: '/v1/mcp/backlog-items/:item/comments/:comment', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.removeBacklogItemComment (public)
  { method: 'patch', path: '/v1/mcp/backlog-items/:item/comments/:comment', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.editBacklogItemComment (public)
  { method: 'get', path: '/v1/mcp/bug-stats', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.bugStatsRoute (public)
  { method: 'get', path: '/v1/mcp/context', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.context (public)
  { method: 'get', path: '/v1/mcp/cycles', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.cycles (public)
  { method: 'get', path: '/v1/mcp/cycles/:cycle/burndown', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.cycleBurndownRoute (public)
  { method: 'post', path: '/v1/mcp/docs', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.addDoc (public)
  { method: 'patch', path: '/v1/mcp/docs/:doc', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.editDoc (public)
  { method: 'get', path: '/v1/mcp/events', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'allow', guest: 'deny' } }, // McpEventsController.list (admin,developer,product)
  { method: 'get', path: '/v1/mcp/issues', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.search (public)
  { method: 'post', path: '/v1/mcp/issues', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.create (public)
  { method: 'delete', path: '/v1/mcp/issues/:issue', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.remove (public)
  { method: 'get', path: '/v1/mcp/issues/:issue', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.getOne (public)
  { method: 'patch', path: '/v1/mcp/issues/:issue', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.update (public)
  { method: 'get', path: '/v1/mcp/issues/:issue/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.comments (public)
  { method: 'post', path: '/v1/mcp/issues/:issue/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.comment (public)
  { method: 'delete', path: '/v1/mcp/issues/:issue/comments/:comment', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.removeComment (public)
  { method: 'patch', path: '/v1/mcp/issues/:issue/comments/:comment', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.editComment (public)
  { method: 'get', path: '/v1/mcp/issues/:issue/links', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.links (public)
  { method: 'patch', path: '/v1/mcp/issues/:issue/status', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.changeStatus (public)
  { method: 'post', path: '/v1/mcp/links', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.link (public)
  { method: 'delete', path: '/v1/mcp/links/:link', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.unlink (public)
  { method: 'post', path: '/v1/mcp/uploads', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.upload (public)
  { method: 'post', path: '/v1/mcp/uploads/ticket/:ticket', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpUploadsController.upload (public)
  { method: 'post', path: '/v1/mcp/uploads/url', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.uploadUrl (public)
  { method: 'get', path: '/v1/mcp/velocity', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // McpController.velocityRoute (public)
  { method: 'get', path: '/v1/milestones', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // MilestonesController.list (ungated)
  { method: 'post', path: '/v1/milestones', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // MilestonesController.create (admin,product,tester)
  { method: 'delete', path: '/v1/milestones/:id', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // MilestonesController.remove (admin)
  { method: 'get', path: '/v1/milestones/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // MilestonesController.findOne (ungated)
  { method: 'patch', path: '/v1/milestones/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // MilestonesController.update (admin,product,tester)
  { method: 'put', path: '/v1/milestones/:id/objectives', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // MilestonesController.putObjectives (admin,product,tester)
  { method: 'post', path: '/v1/platform/auth/change-password', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformAuthController.changePassword (ungated)
  { method: 'post', path: '/v1/platform/auth/login', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformAuthController.login (public)
  { method: 'get', path: '/v1/platform/auth/me', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformAuthController.me (ungated)
  { method: 'get', path: '/v1/platform/plans', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformPlansController.list (ungated)
  { method: 'post', path: '/v1/platform/plans', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformPlansController.create (ungated)
  { method: 'delete', path: '/v1/platform/plans/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformPlansController.remove (ungated)
  { method: 'get', path: '/v1/platform/plans/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformPlansController.get (ungated)
  { method: 'patch', path: '/v1/platform/plans/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformPlansController.update (ungated)
  { method: 'get', path: '/v1/platform/plans/features', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformPlansController.features (ungated)
  { method: 'get', path: '/v1/platform/subscriptions', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformSubscriptionsController.list (ungated)
  { method: 'delete', path: '/v1/platform/subscriptions/:tenantId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformSubscriptionsController.remove (ungated)
  { method: 'get', path: '/v1/platform/subscriptions/:tenantId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformSubscriptionsController.get (ungated)
  { method: 'put', path: '/v1/platform/subscriptions/:tenantId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformSubscriptionsController.upsert (ungated)
  { method: 'post', path: '/v1/platform/subscriptions/:tenantId/cancel', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformSubscriptionsController.cancel (ungated)
  { method: 'get', path: '/v1/platform/tenants', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.list (ungated)
  { method: 'post', path: '/v1/platform/tenants', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.create (ungated)
  { method: 'get', path: '/v1/platform/tenants/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.detail (ungated)
  { method: 'patch', path: '/v1/platform/tenants/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.update (ungated)
  { method: 'patch', path: '/v1/platform/tenants/:id/activate', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.activate (ungated)
  { method: 'patch', path: '/v1/platform/tenants/:id/suspend', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.suspend (ungated)
  { method: 'get', path: '/v1/platform/tenants/overview', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PlatformTenantsController.overview (ungated)
  { method: 'get', path: '/v1/project-stats', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ProjectStatsController.stats (ungated)
  { method: 'get', path: '/v1/projects', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ProjectsController.list (ungated)
  { method: 'post', path: '/v1/projects', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // ProjectsController.create (admin,product,tester)
  { method: 'delete', path: '/v1/projects/:id', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // ProjectsController.remove (admin,product)
  { method: 'get', path: '/v1/projects/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ProjectsController.findOne (ungated)
  { method: 'patch', path: '/v1/projects/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // ProjectsController.update (admin,product,tester)
  { method: 'post', path: '/v1/projects/:id/archive', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // ProjectsController.archive (admin,product)
  { method: 'post', path: '/v1/projects/:id/restore', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // ProjectsController.restore (admin,product)
  // DELIBERATE NARROWING — the one row in this table that does not match
  // `e162e97`. `tester` was 'allow' there, via `project.write`. Publishing a
  // project's test reports to the open internet is an administrative act on the
  // project, and every sibling share route (docs, teams, roadmaps) requires its
  // area's `*.manage`; this one alone sat a rung lower, so a role at Projects
  // "Edit" could publish. Raised to `project.manage`, which `tester` does not
  // hold. Nothing else in the table moves.
  { method: 'post', path: '/v1/projects/:id/share', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // ProjectsController.share (project.manage — narrowed, see above)
  { method: 'get', path: '/v1/projects/:projectId/audit-log', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AuditLogController.list (ungated)
  { method: 'get', path: '/v1/projects/:projectId/groups', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // GroupsController.list (ungated)
  { method: 'post', path: '/v1/projects/:projectId/groups', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // GroupsController.create (admin,developer,product,tester)
  { method: 'delete', path: '/v1/projects/:projectId/groups/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // GroupsController.remove (admin,developer,product,tester)
  { method: 'patch', path: '/v1/projects/:projectId/groups/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // GroupsController.update (admin,developer,product,tester)
  { method: 'post', path: '/v1/projects/:projectId/groups/reorder', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // GroupsController.reorder (admin,developer,product,tester)
  { method: 'get', path: '/v1/projects/:projectId/reports', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ReportsController.list (ungated)
  { method: 'post', path: '/v1/projects/:projectId/reports', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.create (admin,developer,product,tester)
  { method: 'delete', path: '/v1/projects/:projectId/reports/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.remove (admin,developer,product,tester)
  { method: 'get', path: '/v1/projects/:projectId/reports/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ReportsController.findOne (ungated)
  { method: 'patch', path: '/v1/projects/:projectId/reports/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.update (admin,developer,product,tester)
  { method: 'put', path: '/v1/projects/:projectId/reports/:id/sections', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.putSections (admin,developer,product,tester)
  { method: 'patch', path: '/v1/projects/:projectId/reports/:id/testcases/:shortId/result', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.setCaseResult (admin,developer,product,tester)
  { method: 'post', path: '/v1/projects/:projectId/reports/:id/testcases/import', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.import (admin,developer,product,tester)
  { method: 'post', path: '/v1/projects/:projectId/reports/reorder', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // ReportsController.reorder (admin,developer,product,tester)
  { method: 'get', path: '/v1/projects/archived', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // ProjectsController.listArchived (admin,product)
  { method: 'get', path: '/v1/public/docs/:token', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PublicDocsController.view (public)
  { method: 'get', path: '/v1/public/projects/:token', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PublicProjectsController.view (public)
  { method: 'get', path: '/v1/public/roadmaps/:token', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PublicRoadmapsController.view (public)
  { method: 'get', path: '/v1/public/teams/:token', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PublicTeamsController.view (public)
  { method: 'get', path: '/v1/public/teams/:token/items/:itemId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PublicTeamsController.comments (public)
  { method: 'patch', path: '/v1/public/testcases/:projectId/:shortId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // PublicTestcasesController.set (public)
  { method: 'get', path: '/v1/reactions', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ReactionsController.list (ungated)
  { method: 'post', path: '/v1/reactions/toggle', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // ReactionsController.toggle (ungated)
  { method: 'get', path: '/v1/roadmaps', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // RoadmapsController.list (ungated)
  { method: 'post', path: '/v1/roadmaps', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // RoadmapsController.create (admin,product,tester)
  { method: 'delete', path: '/v1/roadmaps/:id', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RoadmapsController.remove (admin)
  { method: 'get', path: '/v1/roadmaps/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // RoadmapsController.findOne (ungated)
  { method: 'patch', path: '/v1/roadmaps/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // RoadmapsController.update (admin,product,tester)
  { method: 'put', path: '/v1/roadmaps/:id/columns', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RoadmapsController.putColumns (admin,product)
  { method: 'put', path: '/v1/roadmaps/:id/items', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'deny', guest: 'deny' } }, // RoadmapsController.putItems (admin,product,tester)
  { method: 'post', path: '/v1/roadmaps/:id/share', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RoadmapsController.share (admin,product)
  { method: 'get', path: '/v1/roadmaps/:roadmapId/items/:itemId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // RoadmapItemActivityController.list (ungated)
  { method: 'post', path: '/v1/roadmaps/:roadmapId/items/:itemId/comments', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // RoadmapItemActivityController.create (admin,developer,product,tester)
  { method: 'delete', path: '/v1/roadmaps/:roadmapId/items/:itemId/comments/:commentId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // RoadmapItemActivityController.remove (admin,developer,product,tester)
  { method: 'patch', path: '/v1/roadmaps/:roadmapId/items/:itemId/comments/:commentId', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // RoadmapItemActivityController.update (admin,developer,product,tester)
  { method: 'get', path: '/v1/roles', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RolesController.list (new)
  { method: 'post', path: '/v1/roles', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RolesController.create (new)
  { method: 'delete', path: '/v1/roles/:key', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RolesController.remove (new)
  { method: 'patch', path: '/v1/roles/:key', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // RolesController.update (new)
  { method: 'get', path: '/v1/saved-views', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // SavedViewsController.list (ungated)
  { method: 'post', path: '/v1/saved-views', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // SavedViewsController.create (ungated)
  { method: 'delete', path: '/v1/saved-views/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // SavedViewsController.remove (ungated)
  { method: 'patch', path: '/v1/saved-views/:id', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // SavedViewsController.update (ungated)
  { method: 'put', path: '/v1/saved-views/reorder', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // SavedViewsController.reorder (ungated)
  { method: 'get', path: '/v1/search', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // SearchController.search (ungated)
  { method: 'get', path: '/v1/settings', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // AppSettingsController.get (admin)
  { method: 'get', path: '/v1/settings/bug-statuses', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AppSettingsController.getBugStatuses (ungated)
  { method: 'put', path: '/v1/settings/bug-statuses', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // AppSettingsController.putBugStatuses (admin)
  { method: 'put', path: '/v1/settings/storage', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // AppSettingsController.putStorage (admin)
  { method: 'get', path: '/v1/settings/task-statuses', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // AppSettingsController.getTaskStatuses (ungated)
  { method: 'put', path: '/v1/settings/task-statuses', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // AppSettingsController.putTaskStatuses (admin)
  { method: 'put', path: '/v1/settings/webhooks', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // AppSettingsController.putWebhooks (admin)
  { method: 'get', path: '/v1/teams', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // TeamsController.list (ungated)
  { method: 'post', path: '/v1/teams', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamsController.create (admin,product)
  { method: 'patch', path: '/v1/teams/:id', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamsController.update (admin,product)
  { method: 'put', path: '/v1/teams/:id/custom-fields', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamsController.setCustomFields (admin,product)
  { method: 'put', path: '/v1/teams/:id/labels', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamsController.setLabels (admin,product)
  { method: 'post', path: '/v1/teams/:id/share', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamsController.share (admin,product)
  { method: 'put', path: '/v1/teams/:id/statuses', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamsController.setStatuses (admin,product)
  { method: 'patch', path: '/v1/teams/:teamId/cycle-config', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamCyclesController.patchConfig (admin,product)
  { method: 'get', path: '/v1/teams/:teamId/cycles', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // TeamCyclesController.list (ungated)
  { method: 'post', path: '/v1/teams/:teamId/cycles', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamCyclesController.create (admin,product)
  { method: 'delete', path: '/v1/teams/:teamId/cycles/:cycleId', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamCyclesController.remove (admin,product)
  { method: 'patch', path: '/v1/teams/:teamId/cycles/:cycleId', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // TeamCyclesController.update (admin,product)
  { method: 'get', path: '/v1/teams/:teamId/cycles/:cycleId/burndown', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // TeamCyclesController.burndown (ungated)
  { method: 'post', path: '/v1/uploads', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UploadsController.upload (ungated)
  // The direct-to-storage halves of the same upload, from main: gated on
  // upload.create like POST /uploads, which every seeded role holds.
  { method: 'post', path: '/v1/uploads/presign', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UploadsController.presign (ungated on main)
  { method: 'get', path: '/v1/files/uploads/:day/:name', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // FilesController.read (any member — the bucket went private)
  { method: 'get', path: '/v1/files/uploads/:name', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // FilesController.readLegacy (same, pre-day-folder keys)
  { method: 'post', path: '/v1/uploads/multipart/complete', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UploadsController.completeMultipart (ungated on main)
  { method: 'post', path: '/v1/uploads/multipart/abort', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UploadsController.abortMultipart (ungated on main)
  { method: 'post', path: '/v1/uploads/test-connection', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UploadsController.testConnection (admin)
  { method: 'get', path: '/v1/users', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'deny' } }, // UsersController.list (admin,developer,product,tester)
  { method: 'post', path: '/v1/users', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.create (admin)
  { method: 'delete', path: '/v1/users/:id', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.remove (admin)
  { method: 'get', path: '/v1/users/:id', expect: { admin: 'allow', product: 'allow', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.findOne (admin,product)
  { method: 'patch', path: '/v1/users/:id', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.update (admin)
  { method: 'patch', path: '/v1/users/:id/password', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.resetPassword (admin)
  // (new) Suspend/reactivate. No pre-change behaviour to audit — the route did
  // not exist at `e162e97`. Encodes the intended design: `user.manage`, which
  // only the seeded `admin` holds, the same gate as the rest of this group.
  { method: 'patch', path: '/v1/users/:id/active', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.setActive (user.manage) (new)
  { method: 'patch', path: '/v1/users/:id/profile', expect: { admin: 'allow', product: 'deny', tester: 'deny', developer: 'deny', guest: 'deny' } }, // UsersController.updateProfile (user.manage) (new)
  { method: 'put', path: '/v1/users/me/profile', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UsersController.putMyProfile (ungated) (new)
  { method: 'put', path: '/v1/users/me/avatar', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UsersController.putMyAvatar (ungated)
  { method: 'put', path: '/v1/users/me/password', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UsersController.changeOwnPassword (ungated)
  { method: 'get', path: '/v1/users/me/personal-statuses', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UsersController.getMyPersonalStatuses (ungated)
  { method: 'put', path: '/v1/users/me/personal-statuses', expect: { admin: 'allow', product: 'allow', tester: 'allow', developer: 'allow', guest: 'allow' } }, // UsersController.putMyPersonalStatuses (ungated)
];
/**
 * Mirrors `PermissionGuard.canActivate`'s decision order for an
 * *authenticated* caller holding `roleKey` — every seeded role is a real,
 * logged-in user, so the "no user" branches of the guard never apply here.
 * Pure and DB-free: `perms` is the permission `Set` `PermissionResolver`
 * would have produced for this role, computed once in `beforeAll` from the
 * very `DEFAULT_ROLES` table the seeder writes into `roles` at boot.
 */
function decideVerdict(access: RouteAccess, perms: Set<Permission>): Verdict {
  if (access.isPublic) return 'allow';
  // Mirrors the guard: `@Requires` (AND) and the opt-in `@RequiresAny` (OR)
  // both apply when both are present.
  const all = access.requires ?? [];
  const any = access.requiresAny ?? [];
  if (all.length > 0 || any.length > 0) {
    if (!all.every((p) => perms.has(p as Permission))) return 'deny';
    if (any.length > 0 && !any.some((p) => perms.has(p as Permission))) return 'deny';
    return 'allow';
  }
  if (access.authenticatedOnly) return 'allow';
  // Mirrors the guard's flipped fallback: a route declaring nothing is
  // undeclared, not public, and nobody may call it. Unreachable while the
  // boot check holds every route to a declaration — if this ever starts
  // deciding a cell, a route lost its decorator.
  return 'deny';
}

describe('Permission seed parity (Gate 1 — metadata-driven, no DB, no HTTP)', () => {
  let app: INestApplication;
  let byKey: Map<string, RouteAccess>;
  const permsByRole = new Map<RoleKey, Set<Permission>>();

  beforeAll(async () => {
    for (const role of DEFAULT_ROLES) {
      permsByRole.set(role.key as RoleKey, new Set(role.permissions));
    }

    // A disconnected connection: `.model()` registration works without ever
    // opening a socket, so every `MongooseModule.forFeature` provider in the
    // whole app resolves without a real MongoDB. Nothing here executes a
    // query, so the connection's disconnected state is never observed.
    const fakeConnection = mongoose.createConnection();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getConnectionToken())
      .useValue(fakeConnection)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();

    byKey = new Map(
      enumerateRoutes(app).map((r) => [`${r.method.toUpperCase()} ${r.path}`, r.access]),
    );
  }, 60000);

  afterAll(async () => {
    await app?.close();
  });

  it('has exactly one parity row per live route — no untested route, no stale row', () => {
    const liveKeys = new Set(byKey.keys());
    const rowKeys = new Set(EXPECTED_VERDICTS.map((r) => `${r.method.toUpperCase()} ${r.path}`));

    const untested = [...liveKeys].filter((k) => !rowKeys.has(k));
    const stale = [...rowKeys].filter((k) => !liveKeys.has(k));

    expect({ untested, stale }).toEqual({ untested: [], stale: [] });
    expect(EXPECTED_VERDICTS.length).toBe(liveKeys.size);
  });

  describe.each(EXPECTED_VERDICTS)('$method $path', (row) => {
    const key = `${row.method.toUpperCase()} ${row.path}`;

    it.each(ROLE_KEYS)('role %s → matches the audited legacy verdict', (role) => {
      const access = byKey.get(key);
      if (!access) throw new Error(`No live route for ${key} — was it removed?`);

      const perms = permsByRole.get(role)!;
      const actual = decideVerdict(access, perms);
      expect(actual).toBe(row.expect[role]);
    });
  });
});
