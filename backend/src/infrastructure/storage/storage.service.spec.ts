import { StorageProvider } from '@application/app-settings/domain/storage.types';
import { BROWSER_UPLOAD_CORS, StorageService, allowsBrowserUpload } from './storage.service';
import type { CORSRule } from '@aws-sdk/client-s3';

/**
 * This one predicate decides, silently, whether a workspace gets direct browser
 * uploads or quietly spends forever on the slow path through the API — it is the
 * "leave the bucket alone, it's already configured" guard. Nothing surfaces when
 * it gets that wrong, so it is worth pinning down here rather than in an
 * integration test that only runs when someone has MinIO up.
 */
describe('allowsBrowserUpload', () => {
  it('accepts the rule the app writes', () => {
    expect(allowsBrowserUpload(BROWSER_UPLOAD_CORS)).toBe(true);
  });

  it('rejects a rule that allows PUT but hides the ETag', () => {
    // The dangerous shape: every part uploads happily and the file can never be
    // joined, because the browser is not allowed to read back what joins them.
    const rule: CORSRule = { AllowedMethods: ['PUT', 'GET'], AllowedOrigins: ['*'] };
    expect(allowsBrowserUpload(rule)).toBe(false);
  });

  it('rejects a read-only rule even when it exposes ETag', () => {
    const rule: CORSRule = {
      AllowedMethods: ['GET', 'HEAD'],
      AllowedOrigins: ['*'],
      ExposeHeaders: ['ETag'],
    };
    expect(allowsBrowserUpload(rule)).toBe(false);
  });

  it('matches the exposed header however it is cased or padded', () => {
    const rule: CORSRule = {
      AllowedMethods: ['PUT'],
      AllowedOrigins: ['*'],
      ExposeHeaders: [' etag '],
    };
    expect(allowsBrowserUpload(rule)).toBe(true);
  });

  it('takes the wildcard some S3-compatible servers allow', () => {
    const rule: CORSRule = { AllowedMethods: ['PUT'], AllowedOrigins: ['*'], ExposeHeaders: ['*'] };
    expect(allowsBrowserUpload(rule)).toBe(true);
  });

  it('rejects a rule with nothing in it rather than assuming the bucket is fine', () => {
    // The SDK types both lists as required; a bucket can still answer with less.
    expect(allowsBrowserUpload({} as CORSRule)).toBe(false);
  });
});

/**
 * The bucket is private now; a member reads a file through a short-lived signed
 * URL the API redirects to. Signing is local (no network), so it can be pinned
 * here without a bucket.
 */
describe('StorageService.readUrl', () => {
  const KEY = 'uploads/2026-10-01/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-shot.png';
  const service = new StorageService();

  it('signs an S3 GET for the key, expiring when asked', async () => {
    const url = new URL(
      await service.readUrl(
        {
          provider: StorageProvider.S3,
          s3Bucket: 'd3-bucket',
          s3Region: 'ap-northeast-2',
          s3Endpoint: 'https://minio.local',
          s3AccessKeyId: 'AKIA',
          s3SecretAccessKey: 'secret',
          maxImageMb: 10,
          maxVideoMb: 100,
        },
        KEY,
        600,
      ),
    );
    expect(url.origin).toBe('https://minio.local');
    expect(url.pathname).toBe(`/d3-bucket/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('signs an S3 GET on the bucket itself, never on a public CDN base', async () => {
    // A CDN in front of a private bucket can't check an S3 signature, so the
    // admin's public base URL must not leak into a signed link.
    const url = new URL(
      await service.readUrl(
        {
          provider: StorageProvider.S3,
          s3Bucket: 'd3-bucket',
          s3Region: 'ap-northeast-2',
          s3AccessKeyId: 'AKIA',
          s3SecretAccessKey: 'secret',
          s3PublicBaseUrl: 'https://cdn.acme.co',
          maxImageMb: 10,
          maxVideoMb: 100,
        },
        KEY,
        600,
      ),
    );
    expect(url.host).toBe('d3-bucket.s3.ap-northeast-2.amazonaws.com');
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('signs an Azure read-only SAS for the blob', async () => {
    const url = new URL(
      await service.readUrl(
        {
          provider: StorageProvider.AZURE,
          azureConnectionString:
            'DefaultEndpointsProtocol=https;AccountName=acct;' +
            `AccountKey=${Buffer.from('k'.repeat(32)).toString('base64')};` +
            'EndpointSuffix=core.windows.net',
          azureContainer: 'files',
          maxImageMb: 10,
          maxVideoMb: 100,
        },
        KEY,
        600,
      ),
    );
    expect(url.host).toBe('acct.blob.core.windows.net');
    expect(url.pathname).toBe(`/files/${KEY}`);
    expect(url.searchParams.get('sp')).toBe('r');
    expect(url.searchParams.get('sig')).toBeTruthy();
  });

  it('refuses when storage is not configured', async () => {
    await expect(
      service.readUrl({ provider: StorageProvider.NONE, maxImageMb: 10, maxVideoMb: 100 }, KEY, 600),
    ).rejects.toThrow();
  });
});
