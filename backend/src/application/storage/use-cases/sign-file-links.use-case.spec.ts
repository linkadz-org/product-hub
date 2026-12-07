import {
  CloudStorageConfig,
  StorageProvider,
  defaultStorageConfig,
} from '@application/app-settings/domain/storage.types';
import { SHARED_FILE_TTL_SECONDS, SignFileLinksUseCase } from './sign-file-links.use-case';

const KEY = 'uploads/2026-10-01/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-shot.png';
const APP_URL = `https://app.acme.co/v1/files/${KEY}`;

function build(storage: CloudStorageConfig) {
  const calls: { key: string; ttl: number }[] = [];
  const useCase = new SignFileLinksUseCase(
    { findByTenant: async () => ({ storage }) } as never,
    {
      readUrl: async (_c: CloudStorageConfig, key: string, ttl: number) => {
        calls.push({ key, ttl });
        return `https://bucket/${key}?sig=1`;
      },
    } as never,
  );
  return { useCase, calls };
}

describe('SignFileLinksUseCase — what a viewer without a session gets', () => {
  const s3 = { ...defaultStorageConfig(), provider: StorageProvider.S3 };

  it('swaps every app file URL for a signed bucket URL, once per file', async () => {
    const { useCase, calls } = build(s3);
    const out = await useCase.execute('t1', {
      content: `<img src="${APP_URL}"><img src="${APP_URL}">`,
      attachments: [{ url: APP_URL, name: 'shot.png' }],
    });
    expect(out.content).toBe(
      `<img src="https://bucket/${KEY}?sig=1"><img src="https://bucket/${KEY}?sig=1">`,
    );
    expect(out.attachments[0].url).toBe(`https://bucket/${KEY}?sig=1`);
    expect(calls).toEqual([{ key: KEY, ttl: SHARED_FILE_TTL_SECONDS }]);
  });

  it('leaves the content alone, and asks the settings nothing, when there is no file in it', async () => {
    const { useCase, calls } = build(s3);
    const value = { content: '<p>no files</p>' };
    await expect(useCase.execute('t1', value)).resolves.toBe(value);
    expect(calls).toEqual([]);
  });

  it('leaves the URLs as they are when the workspace has no storage', async () => {
    const { useCase } = build(defaultStorageConfig());
    await expect(useCase.execute('t1', { url: APP_URL })).resolves.toEqual({ url: APP_URL });
  });
});
