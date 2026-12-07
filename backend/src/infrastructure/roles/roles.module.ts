import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ROLE_REPOSITORY } from '@application/roles/repositories/role.repository';
import { RoleSchema } from './entities/role.schema';
import { RoleRepository } from './repositories/role.repository';

@Module({
  imports: [MongooseModule.forFeature([{ name: 'Role', schema: RoleSchema }])],
  providers: [{ provide: ROLE_REPOSITORY, useClass: RoleRepository }],
  exports: [ROLE_REPOSITORY],
})
export class InfrastructureRolesModule {}
