import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedOnly, AuthUser, Public } from '@core/decorators';
import { JwtPayload } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import {
  ConflictException,
  EntityNotFoundException,
  UnauthorizedDomainException,
} from '@core/exceptions';
import { RegisterUseCase } from '@application/auth/use-cases/register.use-case';
import { LoginUseCase } from '@application/auth/use-cases/login.use-case';
import { GetMeUseCase } from '@application/auth/use-cases/get-me.use-case';
import { RegisterDto } from '@application/auth/dtos/register.dto';
import { LoginDto } from '@application/auth/dtos/login.dto';
import { AuthResponseDto } from '@application/auth/dtos/auth-response.dto';
import { MeResponseDto } from '@application/auth/dtos/me-response.dto';
import { UserMapper } from '@application/users/mappers';
import { fileSessionCookie } from '@application/auth/file-session';
import { UrlBearingRequest } from '@presentation/mcp/mcp-request-url';
import { apiRootUrl } from '@presentation/storage/api-root-url';

/** Just the two cookie calls a handler makes — Express's `Response` has them. */
type CookieResponse = Pick<Response, 'cookie' | 'clearCookie'>;

/**
 * Hand the browser its file session — see `file-session.ts`. Every way into a
 * session calls this, so an `<img src="/v1/files/…">` works from the first page.
 */
function setFileSession(req: UrlBearingRequest, res: CookieResponse, token: string): void {
  const { name, value, options } = fileSessionCookie(token, { apiRoot: apiRootUrl(req) });
  res.cookie(name, value, options);
}

/** The bearer token this request was authenticated with. */
function bearerOf(req: UrlBearingRequest): string {
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : (header ?? '');
  return value.replace(/^Bearer\s+/i, '');
}

@ApiTags('Auth')
@Controller()
export class AuthController {
  constructor(
    private readonly registerUseCase: RegisterUseCase,
    private readonly loginUseCase: LoginUseCase,
    private readonly getMeUseCase: GetMeUseCase,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization-adjacent path is fail-open — a module that forgot to
    // wire it would hand every caller no permissions gate at all, or worse,
    // silently skip the field.
    private readonly permissions: PermissionResolver,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Register a new workspace + first admin' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: UrlBearingRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<AuthResponseDto> {
    const result = await this.registerUseCase.execute({ dto });
    if (result.isFailure) throw new ConflictException(result.error as string);
    const { token, user } = result.getValue();
    setFileSession(req, res, token);
    return { token, user: UserMapper.toResponseDto(user) };
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: 'Log in with email + password' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: UrlBearingRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<AuthResponseDto> {
    const result = await this.loginUseCase.execute({ dto });
    if (result.isFailure) {
      throw new UnauthorizedDomainException(result.error as string);
    }
    const { token, user } = result.getValue();
    setFileSession(req, res, token);
    return { token, user: UserMapper.toResponseDto(user) };
  }

  @Get('me')
  @AuthenticatedOnly()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get the current authenticated user' })
  async me(
    @AuthUser() auth: JwtPayload,
    @Req() req: UrlBearingRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<MeResponseDto> {
    const result = await this.getMeUseCase.execute({ userId: auth.userId });
    if (result.isFailure) throw new EntityNotFoundException(result.error as string);
    // The app calls this on every load, so a session that began before file
    // cookies existed — or whose cookie was cleared — picks one up here.
    setFileSession(req, res, bearerOf(req));
    const user = UserMapper.toResponseDto(result.getValue());
    // Resolved through PermissionResolver — database-sourced, never the JWT,
    // which lives 7 days and would delay a role edit by up to a week.
    const permissions = await this.permissions.permissionsFor(auth.tenantId, auth.userId);
    const roleName = await this.permissions.roleNameFor(auth.tenantId, user.role);
    return { ...user, permissions: Array.from(permissions), roleName };
  }

  /**
   * Public on purpose: it only ever *removes* the file cookie, and a signed-out
   * browser (an expired token) must still be able to drop it. The bearer token
   * itself lives in localStorage and is the client's to forget.
   */
  @Public()
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'Drop the file session cookie' })
  logout(
    @Req() req: UrlBearingRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): { ok: true } {
    const { name, options } = fileSessionCookie('', { apiRoot: apiRootUrl(req) });
    res.clearCookie(name, { path: options.path, httpOnly: true, sameSite: 'lax', secure: options.secure });
    return { ok: true };
  }
}
