import { Module } from '@nestjs/common';
import { InfrastructureRolesModule } from '@infrastructure/roles/roles.module';
import { EnsureDefaultRolesUseCase } from './use-cases/ensure-default-roles.use-case';

const useCases = [EnsureDefaultRolesUseCase];

@Module({
  imports: [InfrastructureRolesModule],
  providers: [...useCases],
  exports: [...useCases, InfrastructureRolesModule],
})
export class ApplicationRolesModule {}
