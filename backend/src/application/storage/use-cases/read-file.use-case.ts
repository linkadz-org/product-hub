import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { IAppSettingsRepository } from '@application/app-settings/repositories/app-settings.repository';
import {
  StorageProvider,
  defaultStorageConfig,
} from '@application/app-settings/domain/storage.types';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { IStorageService } from '../storage.port';
import { isObjectKey } from '../domain/file-url';

/**
 * How long a signed read lives. Long enough for a video to finish streaming its
 * range requests; short enough that a link copied out of devtools is dead before
 * it is worth sharing. The browser caches the redirect for less than this (see
 * `FilesController`), so it never follows one that has already expired.
 */
export const FILE_READ_TTL_SECONDS = 15 * 60;

/**
 * Where a stored file can be read right now: a signed, short-lived URL on the
 * caller's own bucket.
 *
 * The bucket is read from the caller's tenant settings, never from the request,
 * so a key from another workspace resolves against *this* workspace's bucket and
 * finds nothing. Anything that isn't a key this app minted is a 404, the same
 * answer a missing file gets — the route says nothing about what exists.
 */
@Injectable()
export class ReadFileUseCase {
  constructor(
    @Inject(IAppSettingsRepository) private readonly settingsRepo: IAppSettingsRepository,
    @Inject(IStorageService) private readonly storage: IStorageService,
    // Required, never `@Optional()`: an optional dependency on an
    // authorization check is fail-open.
    private readonly permissions: PermissionResolver,
  ) {}

  async execute(tenantId: string, userId: string, key: string): Promise<string> {
    if (!isObjectKey(key)) throw new NotFoundException('File not found');
    // The JWT strategy remembers a user's standing for 30 seconds; the resolver
    // is the cache a suspension clears at once. Holding nothing — suspended, or
    // on a role that was deleted — reads nothing, files included.
    if (!(await this.permissions.permissionsFor(tenantId, userId)).size) {
      throw new NotFoundException('File not found');
    }
    const settings = await this.settingsRepo.findByTenant(tenantId);
    const config = settings?.storage ?? defaultStorageConfig();
    if (config.provider === StorageProvider.NONE) throw new NotFoundException('File not found');
    return this.storage.readUrl(config, key, FILE_READ_TTL_SECONDS);
  }
}
