import { Module } from '@nestjs/common';
import { InfrastructureRolesModule } from '@infrastructure/roles/roles.module';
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

@Module({
  imports: [InfrastructureRolesModule],
  providers: [...useCases],
  exports: [...useCases, InfrastructureRolesModule],
})
export class ApplicationRolesModule {}
