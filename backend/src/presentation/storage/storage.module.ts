import { Module } from '@nestjs/common';
import { ApplicationStorageModule } from '@application/storage/storage.module';
import { UploadsController } from './uploads.controller';
import { FilesController } from './files.controller';

@Module({
  imports: [ApplicationStorageModule],
  controllers: [UploadsController, FilesController],
})
export class StoragePresentationModule {}
