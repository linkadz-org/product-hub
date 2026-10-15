import { Inject, Injectable } from '@nestjs/common';
import { IAppSettingsRepository } from '@application/app-settings/repositories/app-settings.repository';
import {
  StorageProvider,
  defaultStorageConfig,
} from '@application/app-settings/domain/storage.types';
import { IStorageService } from '../storage.port';
import { fileKeysIn, mapFileUrls } from '../domain/file-url';

/**
 * How long a file link on a shared page stays readable. A public page is left
 * open in a tab, so this is generous; it is also the most a link copied off one
 * is worth, which is no more than the page itself already gives away.
 */
export const SHARED_FILE_TTL_SECONDS = 6 * 60 * 60;

/**
 * Content for a reader who has no session — a public share link, the PDF
 * renderer — with each app file URL (`/v1/files/<key>`) replaced by a signed,
 * short-lived URL on the workspace's bucket. Without this every image on a
 * shared page would answer 401, since the bucket itself is private.
 *
 * Takes any response shape and rewrites strings wherever they sit, so a field
 * added to a public view later is covered without being listed here.
 */
@Injectable()
export class SignFileLinksUseCase {
  constructor(
    @Inject(IAppSettingsRepository) private readonly settingsRepo: IAppSettingsRepository,
    @Inject(IStorageService) private readonly storage: IStorageService,
  ) {}

  async execute<T>(tenantId: string, value: T, ttlSeconds = SHARED_FILE_TTL_SECONDS): Promise<T> {
    if (!fileKeysIn(value).size) return value;
    const settings = await this.settingsRepo.findByTenant(tenantId);
    const config = settings?.storage ?? defaultStorageConfig();
    if (config.provider === StorageProvider.NONE) return value;
    return mapFileUrls(value, (key) => this.storage.readUrl(config, key, ttlSeconds));
  }
}
