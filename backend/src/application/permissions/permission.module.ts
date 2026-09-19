import { Global, Module } from '@nestjs/common';
import { InfrastructureRolesModule } from '@infrastructure/roles/roles.module';
import { InfrastructureUsersModule } from '@infrastructure/users/users.module';
import { PermissionResolver } from '@core/presentation/permission-resolver.service';

/**
 * Global so `PermissionGuard` (registered as an `APP_GUARD` in `app.module.ts`
 * — see Task 8) can inject `PermissionResolver` from the root injector, the
 * same way `SharedModule` and `MongooseInfrastructureModule` are global for
 * their own root-injector consumers.
 *
 * `PERMISSION_USER_PORT` is bound inside `InfrastructureUsersModule` (it
 * needs the same `User` Mongoose model the user repository already uses).
 * Nest only lets you re-export a single token from an imported module by
 * re-exporting the whole module, so `InfrastructureUsersModule` itself is
 * exported here — since this module is `@Global()`, that makes
 * `PERMISSION_USER_PORT` (and `IUserRepository`) available everywhere
 * `PermissionResolver` is, which is what both `PermissionResolver` here and
 * Task 6's roles use-cases need.
 *
 * Import direction is deliberately one-way: permissions → roles
 * (infrastructure) and permissions → users (infrastructure). Neither
 * infrastructure module imports the other, and the users *application*
 * module must never import the roles *application* module — that would
 * close a cycle through here once Task 6 has roles use-cases inject
 * `PermissionResolver`.
 */
@Global()
@Module({
  imports: [InfrastructureRolesModule, InfrastructureUsersModule],
  providers: [PermissionResolver],
  exports: [PermissionResolver, InfrastructureUsersModule],
})
export class PermissionModule {}
