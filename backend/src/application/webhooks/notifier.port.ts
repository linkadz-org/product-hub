import { Permission } from '@core/interfaces';
import { WebhookEvent } from '@application/app-settings/domain/webhook.types';

export interface NotifyOptions {
  /**
   * The read permissions the message's content needs — all of them. A hook
   * posts only when its audience role holds every one. Required: a call site
   * that forgot it would otherwise reach every channel.
   */
  requires: Permission[];
  /** Workspace member ids to @mention — resolved per-hook to each provider's ID. */
  mentionUserIds?: string[];
  /**
   * Relative link to the subject, e.g. `/bugs/BUG-12`. The notifier prefixes the
   * workspace base URL and appends it as a `Link:` line, so a channel message is
   * one tap from the item.
   */
  link?: string;
}

/**
 * Port for firing outbound notifications. Implementations are best-effort — they
 * never throw into the calling use-case.
 */
export abstract class INotifier {
  abstract notify(
    tenantId: string,
    event: WebhookEvent,
    text: string,
    opts: NotifyOptions,
  ): Promise<void>;
}
