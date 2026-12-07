import { CloudStorageConfig, StorageProvider } from '@application/app-settings/domain/storage.types';
import { KEY_BODY, appFileUrl, mapStrings } from './file-url';

/**
 * The addresses a workspace's bucket handed out while it was public, as
 * `host/path` with no scheme — what `scripts/migrate-file-urls.ts` looks for in
 * stored content to rewrite to app URLs (`file-url.ts`) before the bucket is
 * made private.
 *
 * Every form the old `publicS3Url` could have produced from this config, plus the
 * other ways AWS addresses the same bucket, since a URL pasted by hand may use
 * either. Settings that changed since a file was uploaded are not here; the
 * script takes those as `--extra-base`.
 */
export function legacyFileBases(config: CloudStorageConfig): string[] {
  const bare = (url: string) => url.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const bases: string[] = [];
  if (config.provider === StorageProvider.S3 && config.s3Bucket) {
    const bucket = config.s3Bucket;
    const region = config.s3Region || 'us-east-1';
    if (config.s3PublicBaseUrl) bases.push(bare(config.s3PublicBaseUrl));
    if (config.s3Endpoint) bases.push(`${bare(config.s3Endpoint)}/${bucket}`);
    bases.push(
      `${bucket}.s3.${region}.amazonaws.com`,
      `${bucket}.s3.amazonaws.com`,
      `${bucket}.s3-${region}.amazonaws.com`,
      `s3.${region}.amazonaws.com/${bucket}`,
      `s3.amazonaws.com/${bucket}`,
    );
  }
  if (config.provider === StorageProvider.AZURE && config.azureContainer) {
    const account = azureBlobHost(config.azureConnectionString ?? '');
    if (account) bases.push(`${account}/${config.azureContainer}`);
  }
  return [...new Set(bases.filter(Boolean))];
}

/** `AccountName=a;EndpointSuffix=core.windows.net` → `a.blob.core.windows.net`. */
function azureBlobHost(connectionString: string): string | null {
  const parts = new Map(
    connectionString
      .split(';')
      .map((p) => p.split(/=(.*)/s).map((x) => x?.trim()) as [string, string])
      .filter(([k, v]) => k && v),
  );
  const blobEndpoint = parts.get('BlobEndpoint');
  if (blobEndpoint) return blobEndpoint.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const account = parts.get('AccountName');
  if (!account) return null;
  return `${account}.blob.${parts.get('EndpointSuffix') || 'core.windows.net'}`;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `value` with every old bucket URL under one of `bases` replaced by the app URL
 * for the same key, and how many were replaced. Only `uploads/…` keys this app
 * minted are touched — anything else on the same host is someone else's.
 * Running it twice changes nothing the second time.
 */
export function rewriteLegacyFileUrls<T>(
  value: T,
  bases: string[],
  apiBase: string,
): { value: T; count: number } {
  if (!bases.length) return { value, count: 0 };
  const pattern = new RegExp(
    String.raw`https?:\/\/(?:${bases.map(escape).join('|')})\/(${KEY_BODY})`,
    'gi',
  );
  let count = 0;
  const rewritten = mapStrings(value, (s) =>
    s.replace(pattern, (_whole, key: string) => {
      count += 1;
      return appFileUrl(apiBase, key);
    }),
  );
  return { value: rewritten, count };
}
