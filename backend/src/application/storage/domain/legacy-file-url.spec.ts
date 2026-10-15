import { StorageProvider, defaultStorageConfig } from '@application/app-settings/domain/storage.types';
import { legacyFileBases, rewriteLegacyFileUrls } from './legacy-file-url';

const API = 'https://app.acme.co/v1';
const KEY = 'uploads/2026-10-01/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-shot.png';
const OLD_KEY = 'uploads/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-first.png';

describe('legacyFileBases — every address the bucket handed out before it went private', () => {
  it('covers an AWS bucket by both of its hostnames and the path style', () => {
    const bases = legacyFileBases({
      ...defaultStorageConfig(),
      provider: StorageProvider.S3,
      s3Bucket: 'd3-bucket',
      s3Region: 'ap-northeast-2',
    });
    expect(bases).toEqual(
      expect.arrayContaining([
        'd3-bucket.s3.ap-northeast-2.amazonaws.com',
        'd3-bucket.s3.amazonaws.com',
        's3.ap-northeast-2.amazonaws.com/d3-bucket',
      ]),
    );
  });

  it('covers an S3-compatible endpoint and the CDN base an admin set', () => {
    const bases = legacyFileBases({
      ...defaultStorageConfig(),
      provider: StorageProvider.S3,
      s3Bucket: 'media',
      s3Endpoint: 'https://minio.acme.co/',
      s3PublicBaseUrl: 'https://cdn.acme.co/assets/',
    });
    expect(bases).toEqual(expect.arrayContaining(['minio.acme.co/media', 'cdn.acme.co/assets']));
  });

  it('covers an Azure container', () => {
    const bases = legacyFileBases({
      ...defaultStorageConfig(),
      provider: StorageProvider.AZURE,
      azureConnectionString:
        'DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=a2V5;EndpointSuffix=core.windows.net',
      azureContainer: 'files',
    });
    expect(bases).toEqual(['acct.blob.core.windows.net/files']);
  });

  it('has nothing for a workspace without storage', () => {
    expect(legacyFileBases(defaultStorageConfig())).toEqual([]);
  });
});

describe('rewriteLegacyFileUrls', () => {
  const bases = ['d3-bucket.s3.ap-northeast-2.amazonaws.com', 'cdn.acme.co/assets'];

  it('turns a bucket URL into the app URL for the same key, in HTML and in fields', () => {
    const doc = {
      description: `<p>crash</p><img src="https://d3-bucket.s3.ap-northeast-2.amazonaws.com/${KEY}">`,
      attachments: [{ url: `http://cdn.acme.co/assets/${OLD_KEY}`, name: 'first.png' }],
    };
    const { value, count } = rewriteLegacyFileUrls(doc, bases, API);
    expect(value.description).toBe(`<p>crash</p><img src="${API}/files/${KEY}">`);
    expect(value.attachments[0].url).toBe(`${API}/files/${OLD_KEY}`);
    expect(count).toBe(2);
  });

  it('leaves a URL on another host, or outside uploads/, alone', () => {
    const doc = {
      a: `https://evil.example/d3-bucket.s3.ap-northeast-2.amazonaws.com/${KEY}`,
      b: 'https://d3-bucket.s3.ap-northeast-2.amazonaws.com/other/thing.png',
      c: `https://github.com/acme/repo/blob/main/${KEY}`,
    };
    const { value, count } = rewriteLegacyFileUrls(doc, bases, API);
    expect(value).toEqual(doc);
    expect(count).toBe(0);
  });

  it('is idempotent — a second run finds nothing', () => {
    const once = rewriteLegacyFileUrls(
      { d: `https://d3-bucket.s3.ap-northeast-2.amazonaws.com/${KEY}` },
      bases,
      API,
    );
    expect(rewriteLegacyFileUrls(once.value, bases, API).count).toBe(0);
  });
});
