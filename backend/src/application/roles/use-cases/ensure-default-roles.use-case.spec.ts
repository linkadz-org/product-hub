import { DEFAULT_ROLES } from '../domain/default-roles';
import { EnsureDefaultRolesUseCase } from './ensure-default-roles.use-case';

const repoStub = () => {
  const store = new Map<string, any>();
  return {
    store,
    findByTenant: jest.fn(async () => [...store.values()]),
    findByKey: jest.fn(async (t: string, k: string) => store.get(k) ?? null),
    save: jest.fn(async (r: any) => { store.set(r.key, r); return r; }),
    delete: jest.fn(),
  };
};

describe('EnsureDefaultRolesUseCase', () => {
  it('creates all five roles on a fresh tenant', async () => {
    const repo = repoStub();
    await new EnsureDefaultRolesUseCase(repo as any).execute('t1');
    expect(repo.save).toHaveBeenCalledTimes(DEFAULT_ROLES.length);
    expect([...repo.store.keys()].sort())
      .toEqual(['admin', 'developer', 'guest', 'product', 'tester']);
  });

  it('is idempotent — a second run writes nothing', async () => {
    const repo = repoStub();
    const uc = new EnsureDefaultRolesUseCase(repo as any);
    await uc.execute('t1');
    repo.save.mockClear();
    await uc.execute('t1');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('never overwrites an admin-edited system role', async () => {
    const repo = repoStub();
    const uc = new EnsureDefaultRolesUseCase(repo as any);
    await uc.execute('t1');
    repo.store.get('guest').setPermissions([]);   // admin tightened guest
    await uc.execute('t1');
    expect(repo.store.get('guest').permissions).toEqual([]);
  });

  it('adds a role that is missing without touching the others', async () => {
    const repo = repoStub();
    const uc = new EnsureDefaultRolesUseCase(repo as any);
    await uc.execute('t1');
    repo.store.delete('tester');
    repo.save.mockClear();
    await uc.execute('t1');
    expect(repo.save).toHaveBeenCalledTimes(1);
  });
});
