import { NotFoundException } from '@nestjs/common';
import {
  CloudStorageConfig,
  StorageProvider,
  defaultStorageConfig,
} from '@application/app-settings/domain/storage.types';
import { Permission } from '@core/interfaces';
import { FILE_READ_TTL_SECONDS, ReadFileUseCase } from './read-file.use-case';

const KEY = 'uploads/2026-10-01/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-shot.png';

function build(
  storage: CloudStorageConfig = { ...defaultStorageConfig(), provider: StorageProvider.S3 },
  held: Permission[] = [Permission.ISSUE_READ_TASK],
) {
  const signed: { tenantBucket?: string; key?: string; ttl?: number }[] = [];
  const useCase = new ReadFileUseCase(
    { findByTenant: async () => ({ storage }) } as never,
    {
      readUrl: async (config: CloudStorageConfig, key: string, ttl: number) => {
        signed.push({ tenantBucket: config.s3Bucket, key, ttl });
        return `https://bucket/${key}?sig=1`;
      },
    } as never,
    { permissionsFor: async () => new Set(held) } as never,
  );
  return { useCase, signed };
}

describe('ReadFileUseCase', () => {
  it("signs a short-lived read of the key in the caller's own storage", async () => {
    const { useCase, signed } = build({
      ...defaultStorageConfig(),
      provider: StorageProvider.S3,
      s3Bucket: 'tenant-bucket',
    });
    await expect(useCase.execute('t1', 'u1', KEY)).resolves.toBe(`https://bucket/${KEY}?sig=1`);
    expect(signed).toEqual([{ tenantBucket: 'tenant-bucket', key: KEY, ttl: FILE_READ_TTL_SECONDS }]);
  });

  it('answers 404 for anything that is not a key this app minted', async () => {
    const { useCase, signed } = build();
    await expect(useCase.execute('t1', 'u1', 'uploads/../secret')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(signed).toEqual([]);
  });

  it('answers 404 when the workspace has no storage', async () => {
    const { useCase } = build(defaultStorageConfig());
    await expect(useCase.execute('t1', 'u1', KEY)).rejects.toBeInstanceOf(NotFoundException);
  });

  // The token outlives a suspension by up to 30 seconds (the JWT strategy's
  // memo), and `PermissionResolver` is the cache a suspension clears at once.
  // Someone who now holds nothing — suspended, or on a deleted role — reads
  // nothing, files included.
  it('refuses someone who holds no permission at all', async () => {
    const { useCase, signed } = build(undefined, []);
    await expect(useCase.execute('t1', 'u1', KEY)).rejects.toBeInstanceOf(NotFoundException);
    expect(signed).toEqual([]);
  });
});
