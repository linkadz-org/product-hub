import { describe, expect, it } from 'vitest';
import { WebhookProvider } from '@/types/enums';
import type { WebhookConfig } from '@/types/dto';
import { hooksMissingAudience } from './WebhooksSection';

const hook = (over: Partial<WebhookConfig>): WebhookConfig => ({
  id: 'h',
  provider: WebhookProvider.LARK,
  name: 'Lark',
  url: 'https://hooks.example/x',
  events: [],
  enabled: true,
  audienceRole: 'tester',
  ...over,
});

const roles = ['admin', 'tester'];

describe('hooksMissingAudience', () => {
  it('passes a hook whose audience is a role of this workspace', () => {
    expect(hooksMissingAudience([hook({})], roles)).toEqual([]);
  });

  it('flags a hook with no audience chosen yet', () => {
    expect(hooksMissingAudience([hook({ audienceRole: '' })], roles)).toEqual([
      WebhookProvider.LARK,
    ]);
  });

  it('lets a switched-off hook wait without one — its picker is hidden until it is on', () => {
    expect(hooksMissingAudience([hook({ enabled: false, audienceRole: '' })], roles)).toEqual([]);
  });

  it('flags a hook whose role was deleted — it sends nothing until re-pointed', () => {
    expect(
      hooksMissingAudience(
        [hook({ provider: WebhookProvider.TELEGRAM, audienceRole: 'gone' })],
        roles,
      ),
    ).toEqual([WebhookProvider.TELEGRAM]);
  });
});
