import { UniqueEntityID } from '@core/domain';
import { UserEntity } from '../domain/entities/user.entity';
import { UserMapper } from '../mappers';
import { UserRepository } from '@infrastructure/users/repositories/user.repository';
import { PROFILE_NOT_YOURS, UpdateUserProfileUseCase } from './update-user-profile.use-case';

const person = (id: string, tenantId = 't1') =>
  UserEntity.create(
    { tenantId, email: `${id}@example.com`, name: id, passwordHash: 'x' },
    new UniqueEntityID(id),
  ).getValue();

function setup(canManage: boolean, target = person('ada')) {
  const update = jest.fn();
  const useCase = new UpdateUserProfileUseCase(
    { findById: async (id: string) => (id === target.id.toString() ? target : null), update } as never,
    { can: async () => canManage } as never,
  );
  return { useCase, update, target };
}

describe('UpdateUserProfileUseCase', () => {
  it('lets anyone edit their own, tidying the areas', async () => {
    const { useCase, update } = setup(false);
    const result = await useCase.execute({
      id: 'ada', tenantId: 't1', actorUserId: 'ada',
      dto: { expertise: [' Budget ', '', 'budget', 'Ảnh AI'], profileNote: ' fast ' },
    });
    expect(result.getValue().expertise).toEqual(['Budget', 'Ảnh AI']);
    expect(result.getValue().profileNote).toBe('fast');
    expect(update).toHaveBeenCalled();
  });

  it('refuses somebody else’s without user.manage, and allows it with', async () => {
    const request = { id: 'ada', tenantId: 't1', actorUserId: 'bob', dto: { expertise: ['Budget'] } };
    const denied = setup(false);
    expect((await denied.useCase.execute(request)).error).toBe(PROFILE_NOT_YOURS);
    expect(denied.update).not.toHaveBeenCalled();
    expect((await setup(true).useCase.execute(request)).isSuccess).toBe(true);
  });

  it('never reaches into another workspace', async () => {
    const { useCase, update } = setup(true, person('ada', 't2'));
    const result = await useCase.execute({ id: 'ada', tenantId: 't1', actorUserId: 'bob', dto: { profileNote: 'x' } });
    expect(result.isFailure).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps a field that was left out', async () => {
    const { useCase, target } = setup(false);
    target.updateProfile({ expertise: ['Budget'], profileNote: 'old' });
    const run = (dto: object) => useCase.execute({ id: 'ada', tenantId: 't1', actorUserId: 'ada', dto });
    await run({ profileNote: 'new' });
    expect(target.expertise).toEqual(['Budget']);
    await run({ expertise: [] });
    expect(target.profileNote).toBe('new');
    expect(target.expertise).toEqual([]);
  });
});

describe('profile fields in storage', () => {
  const repo = new UserRepository({} as never);

  it('survive a save and reload — a missed field would be wiped by any other edit', () => {
    const user = person('ada');
    user.updateProfile({ expertise: ['Budget'], profileNote: 'fast' });
    const back = repo.toDomain(repo.toDocument(user) as never);
    expect(UserMapper.toResponseDto(back)).toMatchObject({ expertise: ['Budget'], profileNote: 'fast' });
  });

  it('read as empty on an account that predates them', () => {
    const { expertise: _e, profileNote: _n, ...old } = repo.toDocument(person('ada'));
    expect(UserMapper.toResponseDto(repo.toDomain(old as never))).toMatchObject({ expertise: [], profileNote: '' });
  });
});
