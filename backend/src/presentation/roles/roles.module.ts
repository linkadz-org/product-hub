import { Module } from '@nestjs/common';
import { ApplicationRolesModule } from '@application/roles/roles.module';
import { RolesController } from './roles.controller';

@Module({
  imports: [ApplicationRolesModule],
  controllers: [RolesController],
})
export class RolesPresentationModule {}
