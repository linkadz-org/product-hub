import { t, type I18nKey } from '@/i18n';

/**
 * API error codes whose server message is written for a developer — they name
 * a permission identifier — and so get a sentence for the person instead.
 * Anything not listed keeps the server's own message, which the API already
 * writes for people.
 */
const FRIENDLY: Record<string, I18nKey> = {
  PERMISSION_DENIED: 'errors.permissionDenied',
  ISSUE_KIND_NOT_READABLE: 'errors.issueKindNotReadable',
  WEBHOOK_AUDIENCE_UNKNOWN: 'settings.webhookAudienceMissing',
};

export function friendlyErrorMessage(code: string | undefined, message: string): string {
  const key = code ? FRIENDLY[code] : undefined;
  return key ? t(key) : message;
}
