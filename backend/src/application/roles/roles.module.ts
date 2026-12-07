import { Module } from '@nestjs/common';
import { InfrastructureRolesModule } from '@infrastructure/roles/roles.module';
import { ApplicationAuditLogModule } from '@application/audit-log/audit-log.module';
import { EnsureDefaultRolesUseCase } from './use-cases/ensure-default-roles.use-case';
import {
  CreateRoleUseCase,
  DeleteRoleUseCase,
  ListRolesUseCase,
  UpdateRoleUseCase,
} from './use-cases/role.use-cases';

// `CreateRoleUseCase`/`UpdateRoleUseCase`/`DeleteRoleUseCase` also depend on
// `PermissionResolver` and `PERMISSION_USER_PORT` — both bound globally by
// the `@Global()` `PermissionModule` (see its doc comment), so neither needs
// an explicit import here, the same way `UsersModule` relies on it.
const useCases = [
  EnsureDefaultRolesUseCase,
  ListRolesUseCase,
  CreateRoleUseCase,
  UpdateRoleUseCase,
  DeleteRoleUseCase,
];

// `ApplicationAuditLogModule` for `RecordActivityUseCase`: who changed whose
// access is recorded through the same engine every other change uses. It
// imports only infrastructure modules, so this closes no cycle.
@Module({
  imports: [InfrastructureRolesModule, ApplicationAuditLogModule],
  providers: [...useCases],
  exports: [...useCases, InfrastructureRolesModule],
})
export class ApplicationRolesModule {}
