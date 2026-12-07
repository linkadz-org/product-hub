import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { WebhookEvent, WebhookProvider } from '../domain/webhook.types';
import { UpdateWebhooksDto } from '../dtos/app-settings.dtos';
import { UpdateWebhooksUseCase, WEBHOOK_AUDIENCE_UNKNOWN } from './app-settings.use-cases';

function useCase() {
  const saved: unknown[] = [];
  const uc = new UpdateWebhooksUseCase(
    { findByTenant: async () => null, save: async (s: unknown) => saved.push(s) } as never,
    new PermissionResolver(
      { findRoleKey: async () => null } as never,
      {
        findByKey: async (_t: string, key: string) =>
          key === 'tester' ? { key, name: 'Tester', permissions: [] } : null,
      } as never,
    ),
  );
  return { uc, saved };
}

const dtoWith = (audienceRole: string, enabled = true) =>
  ({
    webhooks: [
      {
        id: 'h1',
        provider: WebhookProvider.LARK,
        name: 'QA channel',
        url: 'https://hooks.example/qa',
        events: [WebhookEvent.BUG_CREATED],
        enabled,
        audienceRole,
      },
    ],
  }) as UpdateWebhooksDto;

describe('UpdateWebhooksUseCase audience', () => {
  it('saves a hook whose audience is a role of this workspace', async () => {
    const { uc, saved } = useCase();
    const r = await uc.execute({ tenantId: 't1', dto: dtoWith('tester') });
    expect(r.isSuccess).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it('refuses to switch a hook on with no audience', async () => {
    const { uc } = useCase();
    const r = await uc.execute({ tenantId: 't1', dto: dtoWith('') });
    expect(r.error).toBe(WEBHOOK_AUDIENCE_UNKNOWN);
  });

  it('keeps a switched-off hook that has no audience yet', async () => {
    const { uc } = useCase();
    const r = await uc.execute({ tenantId: 't1', dto: dtoWith('', false) });
    expect(r.isSuccess).toBe(true);
  });

  it('refuses an audience role the workspace does not have', async () => {
    // A typo or a deleted role would otherwise save, then silently send nothing.
    const { uc, saved } = useCase();
    const r = await uc.execute({ tenantId: 't1', dto: dtoWith('nope') });
    expect(r.isFailure).toBe(true);
    expect(r.error).toBe(WEBHOOK_AUDIENCE_UNKNOWN);
    expect(saved).toHaveLength(0);
  });
});
