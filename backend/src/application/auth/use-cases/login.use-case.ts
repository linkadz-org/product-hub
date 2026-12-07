import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IUsecaseExecute, JwtPayload, Role } from '@core/interfaces';
import { Result } from '@shared/logic/result';
import { PasswordService } from '@module-shared/services/password.service';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { ITenantRepository } from '@application/tenants/repositories/tenant.repository';
import { LoginDto } from '../dtos/login.dto';
import { AuthResult } from './register.use-case';

@Injectable()
export class LoginUseCase
  implements IUsecaseExecute<{ dto: LoginDto }, Result<AuthResult>>
{
  constructor(
    @Inject(IUserRepository) private readonly users: IUserRepository,
    @Inject(ITenantRepository) private readonly tenants: ITenantRepository,
    private readonly password: PasswordService,
    private readonly jwt: JwtService,
  ) {}

  async execute({ dto }: { dto: LoginDto }): Promise<Result<AuthResult>> {
    const user = await this.users.findByEmail(dto.email);
    // Same message for "no user" and "wrong password" to avoid enumeration.
    if (!user) return Result.fail('Invalid email or password');

    const ok = await this.password.compare(dto.password, user.passwordHash);
    if (!ok) return Result.fail('Invalid email or password');

    // A suspended *account* is already refused by every gated route (it
    // resolves to no role key, the resolver's deny-all branch), but issuing a
    // token anyway would land the person in an application where everything
    // 403s — which reads as the product being broken rather than as their
    // access having been withdrawn. Says why, for the same reason the
    // workspace message below does: the password is already verified, so
    // there is nothing left to enumerate.
    if (!user.isActive) {
      return Result.fail('This account is suspended. Please contact a workspace admin.');
    }

    // A workspace suspended from the platform console stops here — this is the
    // single chokepoint where suspension is enforced, so it has to say *why*
    // rather than reuse the deliberately-vague credentials message.
    const tenant = await this.tenants.findById(user.tenantId);
    if (tenant?.isSuspended) {
      return Result.fail('This workspace is suspended. Please contact support.');
    }

    const payload: JwtPayload = {
      userId: user.id.toString(),
      tenantId: user.tenantId,
      email: user.email,
      name: user.name,
      // `JwtPayload.role` stays the fixed `Role` enum — widening it is out
      // of scope here. Nothing authorizes on it any more (PermissionGuard
      // resolves permissions from the tenant's `roles` collection), but a
      // custom role key still doesn't fit that enum; the cast is a known gap
      // tracked in backend/README.md ("Upgrading to per-tenant roles").
      role: user.role as Role,
    };
    const token = await this.jwt.signAsync(payload);
    return Result.ok({ token, user });
  }
}
