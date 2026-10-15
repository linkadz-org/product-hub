import { Module } from '@nestjs/common';
import { InfrastructureStorageModule } from '@infrastructure/storage/storage.module';
import { InfrastructureAppSettingsModule } from '@infrastructure/app-settings/app-settings.module';
import { UploadMediaUseCase } from './use-cases/upload-media.use-case';
import { CreateUploadUrlUseCase } from './use-cases/create-upload-url.use-case';
import { FinishUploadUseCase } from './use-cases/finish-upload.use-case';
import { TestStorageConnectionUseCase } from './use-cases/test-storage.use-case';
import { ReadFileUseCase } from './use-cases/read-file.use-case';
import { SignFileLinksUseCase } from './use-cases/sign-file-links.use-case';

const useCases = [
  UploadMediaUseCase,
  CreateUploadUrlUseCase,
  FinishUploadUseCase,
  TestStorageConnectionUseCase,
  ReadFileUseCase,
  SignFileLinksUseCase,
];

@Module({
  // Infra storage provides `IStorageService`; app-settings infra provides the
  // per-tenant `IAppSettingsRepository` the use-cases read the config from.
  imports: [InfrastructureStorageModule, InfrastructureAppSettingsModule],
  providers: [...useCases],
  exports: [...useCases],
})
export class ApplicationStorageModule {}
