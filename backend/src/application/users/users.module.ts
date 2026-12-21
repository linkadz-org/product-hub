import { Module } from '@nestjs/common';
import { ApplicationAuditLogModule } from '@application/audit-log/audit-log.module';
import { InfrastructureUsersModule } from '@infrastructure/users/users.module';
import { InfrastructureRolesModule } from '@infrastructure/roles/roles.module';
import {
  CreateUserUseCase,
  GetUsersUseCase,
  GetUserUseCase,
  UpdateUserUseCase,
  UpdateMyAvatarUseCase,
  UpdateUserProfileUseCase,
  DeleteUserUseCase,
  SetUserActiveUseCase,
  ChangePasswordUseCase,
  ResetUserPasswordUseCase,
  GetPersonalStatusesUseCase,
  ReplacePersonalStatusesUseCase,
  TouchUserActivityUseCase,
} from './use-cases';

const useCases = [
  CreateUserUseCase,
  GetUsersUseCase,
  GetUserUseCase,
  UpdateUserUseCase,
  UpdateMyAvatarUseCase,
  UpdateUserProfileUseCase,
  DeleteUserUseCase,
  SetUserActiveUseCase,
  ChangePasswordUseCase,
  ResetUserPasswordUseCase,
  GetPersonalStatusesUseCase,
  ReplacePersonalStatusesUseCase,
  TouchUserActivityUseCase,
];

@Module({
  // `InfrastructureRolesModule` for `ROLE_REPOSITORY` (role-existence check on
  // create/update). `PermissionResolver` needs no import here — it's bound by
  // the `@Global()` `PermissionModule` (see its own doc comment for why that
  // module only imports the roles infra, not the users infra, module).
  imports: [ApplicationAuditLogModule, InfrastructureUsersModule, InfrastructureRolesModule],
  providers: [...useCases],
  exports: [...useCases],
})
export class ApplicationUsersModule {}
