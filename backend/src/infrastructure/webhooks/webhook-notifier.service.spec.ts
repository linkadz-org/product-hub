/**
 * A chat channel is an audience the app can't see into, so each hook names a
 * role that stands for it: the hook only carries what that role may read. The
 * channel is the reader, and it gets no more than its role would on screen.
 */
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import {
  WebhookConfig,
  WebhookEvent,
  WebhookProvider,
  normalizeWebhook,
} from '@application/app-settings/domain/webhook.types';
import { WebhookNotifier } from './webhook-notifier.service';

const ROLES: Record<string, Permission[]> = {
  admin: Object.values(Permission),
  'task-only': [Permission.ISSUE_READ_TASK],
  tester: [Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG],
};

function hook(over: Partial<WebhookConfig>): WebhookConfig {
  return {
    id: over.id ?? 'h',
    provider: WebhookProvider.LARK,
    name: 'chan',
    url: `https://hooks.example/${over.id ?? 'h'}`,
    events: [WebhookEvent.BUG_CREATED, WebhookEvent.COMMENT_MENTION],
    enabled: true,
    audienceRole: 'admin',
    ...over,
  };
}

function notifierWith(hooks: WebhookConfig[]) {
  const resolver = new PermissionResolver(
    { findRoleKey: async () => null } as never,
    {
      findByKey: async (_t: string, key: string) =>
        ROLES[key] ? { key, permissions: ROLES[key] } : null,
    } as never,
  );
  return new WebhookNotifier(
    { findByTenant: async () => ({ webhooks: hooks }) } as never,
    { get: () => 'https://app.example' } as never,
    resolver,
  );
}

describe('WebhookNotifier audience', () => {
  let posted: string[];
  beforeEach(() => {
    posted = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      posted.push(String(url));
      return new Response(JSON.stringify({ code: 0 }), { status: 200 });
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('posts a bug only to channels whose role may read bugs', async () => {
    const n = notifierWith([
      hook({ id: 'qa', audienceRole: 'tester' }),
      hook({ id: 'dev', audienceRole: 'task-only' }),
    ]);
    await n.notify('t1', WebhookEvent.BUG_CREATED, 'New bug', {
      requires: [Permission.ISSUE_READ_BUG],
    });
    expect(posted).toEqual(['https://hooks.example/qa']);
  });

  it('posts nothing to a channel whose role no longer exists', async () => {
    const n = notifierWith([hook({ id: 'gone', audienceRole: 'deleted-role' })]);
    await n.notify('t1', WebhookEvent.COMMENT_MENTION, 'hi', {
      requires: [Permission.ISSUE_READ_TASK],
    });
    expect(posted).toEqual([]);
  });

  it('needs every permission the content requires, not just one', async () => {
    const n = notifierWith([hook({ id: 'dev', audienceRole: 'task-only' })]);
    await n.notify('t1', WebhookEvent.COMMENT_MENTION, 'hi', {
      requires: [Permission.ISSUE_READ_TASK, Permission.DOC_READ],
    });
    expect(posted).toEqual([]);
  });
});

describe('normalizeWebhook', () => {
  it('keeps an empty audience empty — it is "not chosen", not "admin"', () => {
    expect(normalizeWebhook(hook({ audienceRole: '' })).audienceRole).toBe('');
  });

  it('reads a hook saved before audiences existed as an admin channel', () => {
    // Nothing changes for an existing hook on deploy: it already carried
    // everything. The Settings page names it Admin, so the choice is visible
    // and can be narrowed.
    const legacy = hook({});
    delete (legacy as Partial<WebhookConfig>).audienceRole;
    expect(normalizeWebhook(legacy).audienceRole).toBe('admin');
  });
});
