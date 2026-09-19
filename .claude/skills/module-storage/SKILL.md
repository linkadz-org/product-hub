---
name: module-storage
description: Use when working on Storage / Uploads — the tenant-configured S3/Azure upload pipeline behind POST /v1/uploads, its shared frontend upload queue/progress UI (useUploadQueue, UploadProgressList, MediaUploader, AttachmentBar) and the MCP upload routes, at backend/src/{presentation,application,infrastructure}/storage and frontend/src/features/uploads. Related to module-app-settings (credentials + size caps), module-issues/module-docs (attachment fields), module-mcp.
---

# Module: Storage / Uploads

**Apps/paths:** `backend/src/presentation/storage` · `backend/src/application/storage` · `backend/src/infrastructure/storage` · `frontend/src/features/uploads` · `frontend/src/components/{MediaUploader,AttachmentBar}.tsx` · `frontend/src/lib/editor/uploadProgressBar.ts`

## Purpose
Any authenticated user (or an MCP client) sends bytes to `POST /v1/uploads`; the file is classified, size-checked against the tenant's own caps and written to the tenant's S3 bucket or Azure container. The response is a flat `{ url, name, contentType, size }` — there is **no file entity and no upload collection**. Whatever wants the file (an issue, a doc page, a comment, an avatar, an editor block) stores that snapshot itself.

On the frontend everything upload-shaped now goes through one queue (`useUploadQueue`) and one progress renderer (`UploadProgressList`), so a drop, a picker, a paste and an editor block all behave and report identically.

## Where it lives
- Backend
  - Controller: `presentation/storage/uploads.controller.ts` — `POST /uploads` (multipart `file`, `HARD_LIMIT_BYTES = 250MB` at the interceptor), `POST /uploads/test-connection` (`Role.ADMIN`).
  - Use-cases: `application/storage/use-cases/upload-media.use-case.ts` (`UploadMediaUseCase`, the one gate for provider/type/size), `test-storage.use-case.ts` (`TestStorageConnectionUseCase`).
  - Domain: `application/storage/domain/upload-kind.ts` — `UploadKind`, `DOCUMENT_TYPE_BY_EXT`, `MEDIA_TYPE_BY_EXT`, `DOCUMENT_ACCEPT`, `contentTypeFromName()`, `classifyUpload()`.
  - Port: `application/storage/storage.port.ts` — `IStorageService` (`upload`, `testConnection`), `UploadFileInput`.
  - Infra: `infrastructure/storage/storage.service.ts` — S3 (`@aws-sdk/client-s3`) + Azure (`@azure/storage-blob`).
- Frontend
  - `features/uploads/api.ts` — `uploadMedia(file, onProgress?, signal?)` (plain async, callable outside React) and `useUploadMedia()`.
  - `features/uploads/useUploadQueue.ts` — `useUploadQueue()` / `UploadQueue` / `UploadTask`: the sequential upload loop, per-file percent, per-file `AbortController`, error rows.
  - `features/uploads/UploadProgressList.tsx` — the shared row list (name · size · % · dismiss · bar, or a red row with the API's reason).
  - `features/uploads/useMediaAttachments.ts` — composer-side staging (drag/drop/paste) for **image/video only**; now a thin wrapper over `useUploadQueue`. Also exports `isVideoUrl()`.
  - `components/MediaUploader.tsx` — the shared upload **button**.
  - `components/AttachmentBar.tsx` — the shared attachment **row** (`AttachmentBar`, `AttachmentSection`, `AttachmentFile`).
  - `lib/editor/uploadProgressBar.ts` — `createUploadProgressBar(fileName)`: DOM-only progress placeholder for Editor.js blocks (`el`, `set(pct)`, `fail(msg)`), styled off the app's CSS custom properties.
  - Callers: `lib/editor/ResizableImageTool.ts` (`toUrl(file, onProgress)`), `lib/editor/SlashMenu.ts`, `components/ui/RichTextEditor.tsx`, `features/activity/{CommentThread,CommentMedia}.tsx`, `features/docs/components/DocPageEditor.tsx`, `features/public/PublicDocPage.tsx`, `features/issues/IssueDetailMain.tsx`, `features/tasks/NewTaskPage.tsx`, `features/bugs/NewBugPage.tsx`, `features/reports/components/SectionBlock.tsx`, `features/account/MyProfilePage.tsx`.

## Data model & key fields
No collection of its own. Shapes:
- `UploadFileInput` — `{ buffer, contentType, originalName, size }`.
- `UploadedMediaResult` / frontend `UploadedMedia` / `AttachmentFile` — flat `{ url, name, contentType, size }`. `BugAttachment` (issues) and `DocAttachment` (`application/docs/domain/types/doc-attachment.type.ts`) are the **same four fields**, stored as a snapshot.
- `UploadKind` = `image | video | document`.
- `UploadTask` (frontend) — `{ id, name, size, percent, status: 'queued'|'uploading'|'error', error? }`.
- Persisted on other aggregates: `issue.attachments` (`BugAttachment[]`, Mixed in `issue.schema.ts`), `docPage.attachments` (`DocAttachment[]`, Mixed in `doc-page.schema.ts`), comment media URLs (`string[]`), `user.avatarUrl`.
- `CloudStorageConfig` (owned by [[module-app-settings]], `application/app-settings/domain/storage.types.ts`): `provider` (`NONE|S3|AZURE`), `s3Bucket/s3Region/s3Endpoint/s3AccessKeyId/s3SecretAccessKey/s3PublicBaseUrl`, `azureConnectionString/azureContainer`, `maxImageMb`, `maxVideoMb`, `maxDocMb?` (falls back to `DEFAULT_MAX_DOC_MB = 25`).
- Object keys are foldered by UTC day: `uploads/yyyy-mm-dd/<uuid>-<sanitized-filename>`.

## API surface
- `POST /v1/uploads` — JWT; multipart field `file`; returns the flat upload result. 400 when storage is `NONE` or the type isn't accepted, 413 with the tenant's own cap in the message.
- `POST /v1/uploads/test-connection` — `Role.ADMIN`; body `UpdateStorageDto` (partial, blank secrets merge over the saved config); 400 with the provider's reason.
- MCP (see [[module-mcp]], `presentation/mcp/mcp-uploads.controller.ts`): tool `upload_file` → `McpUploadFileUseCase` (base64 in the JSON-RPC body, `MCP_UPLOAD_MAX_BYTES = 7MB` decoded); tool `create_upload_url` → `McpCreateUploadUrlUseCase` issues a ticket, spent by `POST /v1/mcp/uploads/ticket/:ticket` (`@Public()`, multipart, **any** field name via `AnyFilesInterceptor`, `MCP_UPLOAD_TICKET_TTL_SECONDS = 30min`, `MCP_UPLOAD_TICKET_MAX_BYTES = 250MB`). Both funnel into the same `UploadMediaUseCase` — MCP re-decides nothing about types or caps.

## Relationships to other modules
- [[module-app-settings]] — owns `CloudStorageConfig` via `IAppSettingsRepository`; `UploadMediaUseCase` reads it **fresh on every upload**, so a Settings → Storage edit takes effect instantly. Edited in Settings (`CloudStorageSection.tsx`).
- [[module-issues]] / [[module-bugs]] / [[module-tasks]] — `issue.attachments` is filled by `AttachmentSection` on `IssueDetailMain.tsx`, `NewBugPage.tsx`, `NewTaskPage.tsx`; the list is saved as **one whole field**, and `issue-diff.ts` renders attachment changes into the activity feed.
- [[module-docs]] — `docPage.attachments` via `AttachmentBar` in `DocPageEditor.tsx` and (read-only) `PublicDocPage.tsx`; doc body images go through the Editor.js tools.
- [[module-activity]] — comment composer staging is `useMediaAttachments`; `CommentMedia.tsx` renders both saved media and live `UploadTask` rows.
- [[module-mcp]] — `upload_file` / `create_upload_url` reuse this pipeline; an MCP-written attachment may carry an empty `contentType`, which `AttachmentBar.mediaKind()` compensates for by sniffing the URL extension.
- [[module-users]] / [[module-account]] — avatar upload calls `uploadMedia` directly after `compressAvatar` (`lib/image.ts`).
- [[module-auth]] — tenant always comes from the JWT, never the body. The MCP ticket route is the one `@Public()` exception; the ticket itself carries the tenant.

## Gotchas & conventions
- **New upload surface? Compose, don't hand-roll.** Use `MediaUploader` (button), `useUploadQueue` (loop/abort/errors) and `UploadProgressList` (rows), or `AttachmentBar`/`AttachmentSection` for a whole attachment row. Writing a bare `uploadMedia` + spinner is how the surfaces drifted before: no percent, no abort, and a failure that vanished with the toast.
- **`AttachmentBar` replaced the deleted `features/docs/components/DocAttachments.tsx`.** Don't reintroduce a per-feature attachment list; docs and issues share this component precisely so a chip, a thumbnail and a video tile can't diverge.
- **Two ways in must share one queue.** A surface with both a picker and a drop zone creates one `useUploadQueue()` and passes it to `<MediaUploader queue={queue} progress="none">` (see `AttachmentBar`); otherwise each route keeps its own rows and the same file appears twice.
- **`onUploadedAll`, not `onUploaded`, when appending to a list.** `onUploaded` fires per file from the closure captured when the picker opened, so picking four files would append each to the pre-batch list and only the last would survive. `AttachmentBar.uploadAll` appends the whole batch for the same reason.
- **Size/type limits live in two places, both server-side.** `HARD_LIMIT_BYTES = 250MB` (interceptor, abuse ceiling) and the real per-kind cap in `UploadMediaUseCase` from the tenant config. The frontend has no size check at all — it just renders the 413 message. `accept` strings (`AttachmentBar.ACCEPT`, `MediaUploader` default `image/*,video/*`) are UI filters only.
- **Extension beats MIME for documents.** `classifyUpload` resolves documents from `DOCUMENT_TYPE_BY_EXT` and stores *that* type, so `spec.pdf` sent as `text/html` can't be served back as a page from the storage domain. `svg` is deliberately absent from `MEDIA_TYPE_BY_EXT` (an SVG on a public URL is a script). `classifyUpload` returning `null` → 400.
- **Retry/abort:** there is no automatic retry anywhere. `useUploadQueue` keeps one `AbortController` per task; `dismiss(id)` aborts an in-flight transfer, and unmounting aborts everything still going. An aborted task is removed silently (never shown as an error). A **failed** task stays as a row until dismissed; a **successful** one disappears (the resulting thumbnail/chip is the confirmation). A new batch clears the previous batch's error rows; `clearErrors()` does it manually.
- **Uploads are sequential on purpose** — bandwidth, and one rejected file must not cancel the rest. `queue.upload()` resolves with the survivors, so always check `added.length` before committing.
- **Progress means "bytes sent", not "stored".** `onProgress` reaches 100 when the last byte leaves the browser; `uploadProgressBar.set()` shows `uploads.finishing` at 100 rather than a full bar. Only the resolved promise means done. `e.total` can be absent behind a proxy — the bar then stays put rather than inventing a number.
- **Attaching is always a second step, owned by the entity.** Upload returns a URL; the caller pushes it into `issue.attachments` / `docPage.attachments` / comment `mediaUrls` and saves that entity. Same over MCP: `upload_file` then `update_issue` / `add_comment`.
- **Editor.js tools are plain DOM** — no React, no `components/ui`. Use `createUploadProgressBar` there; `ResizableImageTool.toUrl()` falls back to an inline compressed data URL (`compressImageFile`) when the upload fails or storage isn't configured, so images keep working with zero config. `SlashMenu` has no room for a bar and counts the percentage into its inline placeholder text instead.
- `useMediaAttachments.isMediaFile` still accepts only `image/*` and `video/*` — a comment composer can never stage a PDF. Use `AttachmentBar` when documents are needed.
- All user-facing strings are i18n keys under `uploads.*` / `attachments.*` (`frontend/src/i18n/{en,ko}.ts`).
- S3 auto-creates the bucket on a first `NoSuchBucket` and retries once; Azure has no such fallback. `StorageProvider.NONE` short-circuits with a 400 before the port is touched.

## Related skills
[[module-app-settings]] [[module-activity]] [[module-docs]] [[module-issues]] [[module-bugs]] [[module-tasks]] [[module-mcp]] [[module-users]] [[module-account]] [[module-auth]]
