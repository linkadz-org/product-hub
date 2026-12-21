import { UniqueEntityID } from '@core/domain';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { UserEntity } from '@application/users/domain/entities/user.entity';
import { UpdateUserProfileUseCase } from '@application/users/use-cases';
import { McpServerFactory } from '@presentation/mcp/mcp-server.factory';
import { McpListMembersUseCase, McpUpdateMemberProfileUseCase, type McpActor } from '.';

const actor: McpActor = {
  tenantId: 't1', keyId: 'k1', keyName: 'Key', userId: 'lead', scope: ApiKeyScope.READ_WRITE, clientName: 'c',
};

const person = (id: string, over: object = {}) =>
  UserEntity.create(
    { tenantId: 't1', email: `${id}@example.com`, name: id, passwordHash: 'x', ...over },
    new UniqueEntityID(id),
  ).getValue();

function repoOf(people: UserEntity[]) {
  return {
    findByTenant: jest.fn(async (_t: string, q: { page: number; limit: number }) => ({
      data: people.slice((q.page - 1) * q.limit, q.page * q.limit),
    })),
    findById: async (id: string) => people.find((p) => p.id.toString() === id) ?? null,
    update: jest.fn(),
  };
}

describe('McpListMembersUseCase', () => {
  it('returns areas and note, without suspended people', async () => {
    const users = repoOf([
      person('zed', { expertise: ['Budget'], profileNote: 'careful' }),
      person('ann'),
      person('gone', { isActive: false }),
    ]);
    const members = (await new McpListMembersUseCase(users as never).execute({ actor })).getValue();
    expect(members.map((m) => m.name)).toEqual(['ann', 'zed']);
    expect(members[1]).toMatchObject({ expertise: ['Budget'], profileNote: 'careful' });
    expect(members[1]).not.toHaveProperty('passwordHash');
  });

  it('does not stop at the first hundred', async () => {
    const users = repoOf(Array.from({ length: 130 }, (_, i) => person(`p${i}`)));
    const members = (await new McpListMembersUseCase(users as never).execute({ actor })).getValue();
    expect(members).toHaveLength(130);
  });
});

describe('McpUpdateMemberProfileUseCase', () => {
  function setup(held: boolean) {
    const people = [person('lead'), person('ryan')];
    const users = repoOf(people);
    const permissions = { can: async () => held };
    const events = { append: jest.fn() };
    const useCase = new McpUpdateMemberProfileUseCase(
      users as never,
      new UpdateUserProfileUseCase(users as never, permissions as never),
      events as never,
      permissions as never,
    );
    return { useCase, users, events, people };
  }

  it('finds a person by name, saves, and records it in the MCP history', async () => {
    const { useCase, events, people } = setup(true);
    const result = await useCase.execute({ actor, dto: { person: 'Ryan', expertise: ['Số liệu'] } });
    expect(result.getValue().expertise).toEqual(['Số liệu']);
    expect(people[1].expertise).toEqual(['Số liệu']);
    expect(events.append.mock.calls[0][0]).toMatchObject({ entity: 'member', entityTitle: 'ryan', userName: 'lead' });
  });

  it('edits the key owner when no person is named, even without user.manage', async () => {
    const { useCase, people } = setup(false);
    expect((await useCase.execute({ actor, dto: { profileNote: 'hi' } })).isSuccess).toBe(true);
    expect(people[0].profileNote).toBe('hi');
  });

  it('refuses somebody else without user.manage, writing nothing', async () => {
    const { useCase, users, events } = setup(false);
    const result = await useCase.execute({ actor, dto: { person: 'ryan', expertise: ['x'] } });
    expect(result.error).toContain('user.manage');
    expect(users.update).not.toHaveBeenCalled();
    expect(events.append).not.toHaveBeenCalled();
  });

  it('refuses an unknown name and an empty change', async () => {
    const { useCase } = setup(true);
    expect((await useCase.execute({ actor, dto: { person: 'nobody', expertise: [] } })).error).toContain('ryan');
    expect((await useCase.execute({ actor, dto: { person: 'ryan' } })).isFailure).toBe(true);
  });
});

describe('list_members reply', () => {
  it('says what each person covers in words an assistant can split work by', async () => {
    const factory = Object.create(McpServerFactory.prototype) as McpServerFactory;
    const users = repoOf([person('felix', { expertise: ['Ảnh AI', 'Naver'], profileNote: 'one\n- two' }), person('new')]);
    Object.assign(factory, {
      permissions: { can: async () => true, permissionsFor: async () => new Set(['mcp.read', 'user.read']) },
      listMembers: new McpListMembersUseCase(users as never),
    });
    const server = factory.create({ actor, apiUrl: 'https://api.example.com/v1/mcp' });
    const tools = (server as unknown as {
      _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<{ content: { text: string }[] }> }>;
    })._registeredTools;
    const reply = await tools.list_members.handler({}, {});
    expect(reply.content[0].text).toBe(
      '- felix <felix@example.com> [tester]\n  Areas: Ảnh AI, Naver\n  Note: one\n    - two\n' +
        '- new <new@example.com> [tester]\n  Areas: (none set)',
    );
  });
});
