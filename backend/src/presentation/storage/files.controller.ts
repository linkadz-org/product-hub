import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiExcludeController } from '@nestjs/swagger';
import { AuthenticatedOnly, AuthUser } from '@core/decorators';
import { JwtPayload } from '@core/interfaces';
import { ReadFileUseCase } from '@application/storage/use-cases/read-file.use-case';

/**
 * How long the browser may reuse a redirect before asking again — well inside
 * the signed URL's own life (`FILE_READ_TTL_SECONDS`), so a cached redirect never
 * points at an expired signature. Without it every re-render of a page would
 * re-ask the API for every image on it.
 */
const REDIRECT_MAX_AGE_SECONDS = 5 * 60;

/**
 * `GET /v1/files/<key>` — the address every stored file has now that the bucket
 * is private (see `file-url.ts`).
 *
 * Any signed-in member of the workspace may read any of its files: they are the
 * screenshots and attachments of the work they can already see, and the product
 * owner's call was "members, yes; the rest of the internet, no". The caller is
 * whoever the JWT says — from the bearer header, or the HttpOnly file cookie an
 * `<img>` tag sends (`file-session.ts`) — so a suspended account or workspace is
 * refused here exactly as it is everywhere else.
 *
 * Answers with a redirect to a short-lived signed URL on the bucket rather than
 * streaming the bytes: a video's range requests then go straight to the
 * provider, and the API never holds a large file in memory.
 */
@ApiExcludeController()
@Controller('files')
export class FilesController {
  constructor(private readonly readFile: ReadFileUseCase) {}

  /** `uploads/yyyy-mm-dd/<uuid>-<name>` — every key since 2026-07-21. */
  @Get('uploads/:day/:name')
  @AuthenticatedOnly()
  async read(
    @AuthUser() auth: JwtPayload,
    @Param('day') day: string,
    @Param('name') name: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.redirect(auth, `uploads/${day}/${name}`, res);
  }

  /** `uploads/<uuid>-<name>` — the first day's keys, before day folders. */
  @Get('uploads/:name')
  @AuthenticatedOnly()
  async readLegacy(
    @AuthUser() auth: JwtPayload,
    @Param('name') name: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.redirect(auth, `uploads/${name}`, res);
  }

  private async redirect(auth: JwtPayload, key: string, res: Response): Promise<void> {
    const signed = await this.readFile.execute(auth.tenantId, auth.userId, key);
    // `private`: the redirect is this member's, never a shared cache's.
    res.setHeader('Cache-Control', `private, max-age=${REDIRECT_MAX_AGE_SECONDS}`);
    // Helmet's default is `same-origin`, which would stop a web app on another
    // host (or port, in dev) from embedding the image at all. The route is
    // already gated on the session, so this widens nothing.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.redirect(302, signed);
  }
}
