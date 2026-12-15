import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import {
  CurrentUser,
  type AuthedRequest,
} from '../common/decorators/current-user.decorator.js';
import {
  AllowWhilePasswordChangeRequired,
  AuthRateLimit,
  Public,
  RefreshRateLimit,
} from '../common/decorators/public.decorator.js';
import { ok } from '../common/envelope.js';
import type { Env } from '../config/env.js';
import type { AuthUser } from './auth-user.js';
import { AuthService, type Session } from './auth.service.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { PasswordResetService } from './password-reset.service.js';
import { resetEmailEnabled } from './mailer.js';
import { PreferencesDto } from './dto/preferences.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { REFRESH_TTL_MS, type TokenMeta } from './token.service.js';

export const REFRESH_COOKIE = 'kafala_rt';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

function meta(req: Request): TokenMeta {
  return {
    userAgent: req.headers['user-agent']?.slice(0, 512) ?? null,
    ip: req.ip ?? null,
  };
}

/** Cookie-authenticated endpoints also require this header (CSRF defence on top of SameSite=Strict). */
function requireCsrfHeader(req: Request): void {
  if (req.headers['x-requested-with'] !== 'kafala') {
    throw new ForbiddenException('Missing X-Requested-With header.');
  }
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(PasswordResetService) private readonly resets: PasswordResetService,
  ) {}

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.get('REFRESH_COOKIE_SECURE', { infer: true }),
      path: REFRESH_COOKIE_PATH,
    };
  }

  private respond(res: Response, s: Session) {
    res.cookie(REFRESH_COOKIE, s.refreshToken, {
      ...this.cookieOptions(),
      maxAge: REFRESH_TTL_MS,
    });
    return ok({ accessToken: s.accessToken, user: s.user });
  }

  @Public()
  @AuthRateLimit()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign in; returns an access token and sets the refresh cookie',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(
      res,
      await this.auth.login(dto.email, dto.password, meta(req)),
    );
  }

  @Public()
  @RefreshRateLimit()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Rotate the refresh cookie and issue a new access token',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    requireCsrfHeader(req);
    return this.respond(
      res,
      await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], meta(req)),
    );
  }

  @Public()
  @AllowWhilePasswordChangeRequired()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke this session and clear the refresh cookie' })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    requireCsrfHeader(req);
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }

  @Post('logout-all')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Sign out on every device (bumps token_version)' })
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutAll(user, meta(req));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }

  @AllowWhilePasswordChangeRequired()
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in user' })
  me(@CurrentUser() user: AuthUser) {
    return ok(user);
  }

  @AllowWhilePasswordChangeRequired()
  @Patch('me/preferences')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update own preferences (language)' })
  async preferences(
    @CurrentUser() user: AuthUser,
    @Body() dto: PreferencesDto,
    @Req() req: Request,
  ) {
    return ok(await this.auth.updateLanguage(user, dto.language, req.ip ?? null));
  }

  @AllowWhilePasswordChangeRequired()
  @AuthRateLimit()
  @Post('change-password')
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Change own password; ends other sessions and sets a new refresh cookie',
  })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const refreshToken = await this.auth.changePassword(
      user,
      dto.currentPassword,
      dto.newPassword,
      meta(req),
      (req as AuthedRequest).tokenVersion!,
    );
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...this.cookieOptions(),
      maxAge: REFRESH_TTL_MS,
    });
  }

  @Public()
  @Get('forgot-password')
  @ApiOperation({
    summary: 'Whether reset emails are sent (false in production without SMTP: ask an admin for a link)',
  })
  forgotPasswordOptions() {
    // The same answer for everyone; it never depends on an account. GET /settings carries the same flag.
    return ok({
      resetEmailEnabled: resetEmailEnabled({
        NODE_ENV: this.config.get('NODE_ENV', { infer: true }),
        SMTP_URL: this.config.get('SMTP_URL', { infer: true }),
      }),
    });
  }

  @Public()
  @AuthRateLimit()
  @Post('forgot-password')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Email a reset link if the account exists (always 202)',
  })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    await this.resets.forgot(dto.email, meta(req));
    return ok({ ok: true });
  }

  @Public()
  @AuthRateLimit()
  @Post('reset-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Set a new password with an emailed reset token' })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.resets.reset(dto.token, dto.newPassword, meta(req));
  }
}
