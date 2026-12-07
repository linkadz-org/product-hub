import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { InfrastructureRolesModule } from '@infrastructure/roles/roles.module';
import { UserSchema } from '@infrastructure/users/entities/user.schema';
import { PermissionUserAdapter } from '@infrastructure/users/repositories/permission-user.adapter';
import { PERMISSION_RESOLVER } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { PERMISSION_USER_PORT } from '@application/permissions/permission-user.port';

/**
 * Global so `PermissionGuard` (registered as an `APP_GUARD` in `app.module.ts`
 * — see Task 8) can inject `PermissionResolver` from the root injector, the
 * same way `SharedModule` and `MongooseInfrastructureModule` are global for
 * their own root-injector consumers.
 *
 * `PermissionUserAdapter` needs the `User` Mongoose model. Rather than having
 * `InfrastructureUsersModule` bind and export `PERMISSION_USER_PORT` (which
 * would force re-exporting that whole module here — Nest only lets you
 * re-export a *single* token from an imported module when that token is one
 * of *your own* providers, not merely inherited via `imports` — and, because
 * this module is `@Global()`, would put every other export of
 * `InfrastructureUsersModule` — `IUserRepository` today, anything added
 * later — on the root injector for free, with no explicit import needed
 * anywhere in the app), this module registers its own
 * `MongooseModule.forFeature([{ name: 'User', schema: UserSchema }])` and
 * binds `PERMISSION_USER_PORT` as a local provider. `forFeature` reuses the
 * already-compiled `User` model on the shared connection when the name is
 * already registered (see `@nestjs/mongoose/dist/mongoose.providers.js`), so
 * this does not open a second connection or redeclare the schema — it is a
 * second *registration* of the same model on the same connection, which is
 * how multiple modules are meant to share one Mongoose model. The result:
 * the global export surface here is exactly three tokens —
 * `PermissionResolver`, `PERMISSION_RESOLVER` and `PERMISSION_USER_PORT` —
 * not an entire module's worth of bindings.
 *
 * Import direction is deliberately one-way: permissions → roles
 * (infrastructure) and permissions → users (schema only, not the users
 * infrastructure module). The users *application* module must never import
 * the roles *application* module — that would close a cycle through here
 * once Task 6 has roles use-cases inject `PermissionResolver`.
 */
@Global()
@Module({
  imports: [
    InfrastructureRolesModule,
    MongooseModule.forFeature([{ name: 'User', schema: UserSchema }]),
  ],
  providers: [
    PermissionResolver,
    // The same singleton under both names: `PERMISSION_RESOLVER` is the core
    // contract `PermissionGuard` injects (core must not import
    // `@application/*`); the class token is what the use-cases and
    // controllers that already hold a typed reference inject. `useExisting`
    // — not `useClass` — so both resolve to one instance and therefore one
    // cache; a second instance would serve a separately-expiring copy and
    // make `invalidateUser` miss.
    { provide: PERMISSION_RESOLVER, useExisting: PermissionResolver },
    { provide: PERMISSION_USER_PORT, useClass: PermissionUserAdapter },
  ],
  exports: [PermissionResolver, PERMISSION_RESOLVER, PERMISSION_USER_PORT],
})
export class PermissionModule {}
