/** Chat platforms an outbound webhook can post to. */
export enum WebhookProvider {
  LARK = 'lark',
  TELEGRAM = 'telegram',
}

export const WEBHOOK_PROVIDERS: WebhookProvider[] = [
  WebhookProvider.LARK,
  WebhookProvider.TELEGRAM,
];

/** Events that can trigger an outbound webhook. */
export enum WebhookEvent {
  BUG_CREATED = 'bug-created',
  BUG_ASSIGNED = 'bug-assigned',
  COMMENT_MENTION = 'comment-mention',
}

export const WEBHOOK_EVENTS: WebhookEvent[] = [
  WebhookEvent.BUG_CREATED,
  WebhookEvent.BUG_ASSIGNED,
  WebhookEvent.COMMENT_MENTION,
];

/**
 * Maps a workspace member to their identity on the chat platform, so an event
 * that names them can @mention them. `providerUserId` is a Lark `open_id` or a
 * Telegram numeric user id; `displayName` is the fallback text shown in the ping.
 */
export interface WebhookMemberMapping {
  userId: string;
  providerUserId: string;
  displayName: string;
}

/**
 * A single outbound webhook — one per chat provider. Lark posts to `url` (an
 * incoming-webhook URL); Telegram uses `botToken` + `chatId` against the Bot API.
 */
export interface WebhookConfig {
  id: string;
  provider: WebhookProvider;
  name: string;
  url: string;
  botToken?: string;
  chatId?: string;
  events: WebhookEvent[];
  enabled: boolean;
  memberMappings?: WebhookMemberMapping[];
  /**
   * The role key that stands for the people in this channel. A message goes out
   * only when this role may read what it describes — a bug to a channel whose
   * role can't read bugs is never sent. A missing or deleted role sends nothing.
   * Empty means "not chosen yet", allowed only while the hook is switched off.
   */
  audienceRole: string;
}

/** What a hook saved before `audienceRole` existed is read as: it already
 *  carried everything, so nothing changes on deploy until an admin narrows it. */
export const LEGACY_WEBHOOK_AUDIENCE = 'admin';

/** Back-fill fields for hooks stored before they existed: `provider` (all
 *  Lark) and `audienceRole` (see {@link LEGACY_WEBHOOK_AUDIENCE}). */
export function normalizeWebhook(hook: WebhookConfig): WebhookConfig {
  return {
    ...hook,
    provider: hook.provider ?? WebhookProvider.LARK,
    // `??`, not `||`: an empty audience is a choice not yet made, not a legacy hook.
    audienceRole: hook.audienceRole ?? LEGACY_WEBHOOK_AUDIENCE,
  };
}
