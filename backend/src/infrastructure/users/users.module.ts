import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IUserRepository } from '@application/users/repositories/user.repository';
import { PERMISSION_USER_PORT } from '@core/presentation/permission-user.port';
import { UserSchema } from './entities/user.schema';
import { UserRepository } from './repositories/user.repository';
import { PermissionUserAdapter } from './repositories/permission-user.adapter';

@Module({
  imports: [MongooseModule.forFeature([{ name: 'User', schema: UserSchema }])],
  providers: [
    { provide: IUserRepository, useClass: UserRepository },
    { provide: PERMISSION_USER_PORT, useClass: PermissionUserAdapter },
  ],
  exports: [IUserRepository, PERMISSION_USER_PORT],
})
export class InfrastructureUsersModule {}
