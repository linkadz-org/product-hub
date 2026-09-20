import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { GlobalSearchUseCase } from '@application/search/use-cases';
import { ISearchableRepository } from '@application/search/repositories/searchable.repository';
import { SearchPresentationModule } from './search.module';

/**
 * There is no MongoDB in CI/dev for this task, so the only way to prove the DI
 * graph actually resolves — token names match, all seven repositories land in
 * the `ISearchableRepository` array, nothing is missing a provider — is to
 * compile the real module graph here with the six Mongoose models stubbed out.
 * A stub model is safe because the repository constructors only store the
 * injected model; they never call it until `.search()` runs.
 *
 * `PermissionResolver` reaches `SearchController` from the `@Global()`
 * `PermissionModule` in the real app. Importing that module here would drag
 * in the `User` Mongoose model and the roles infrastructure — exactly the
 * live-connection dependency this spec exists to avoid — so a local
 * `@Global()` module supplies a **real** resolver over stub ports instead.
 * It resolves to the empty (fail-closed) set if anything ever calls it; the
 * filtering outcomes themselves are asserted in
 * `global-search.use-case.spec.ts`.
 */
@Global()
@Module({
  providers: [
    {
      provide: PermissionResolver,
      useValue: new PermissionResolver(
        { findRoleKey: async () => null } as never,
        { findByKey: async () => null } as never,
      ),
    },
  ],
  exports: [PermissionResolver],
})
class StubPermissionModule {}

describe('SearchPresentationModule (DI graph)', () => {
  it('compiles without a live Mongo connection and resolves all seven searchable repositories', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [StubPermissionModule, SearchPresentationModule],
    })
      .overrideProvider(getModelToken('Issue'))
      .useValue({})
      .overrideProvider(getModelToken('Doc'))
      .useValue({})
      .overrideProvider(getModelToken('DocPage'))
      .useValue({})
      .overrideProvider(getModelToken('Project'))
      .useValue({})
      .overrideProvider(getModelToken('Report'))
      .useValue({})
      .overrideProvider(getModelToken('Roadmap'))
      .useValue({})
      .compile();

    const useCase = moduleRef.get(GlobalSearchUseCase);
    expect(useCase).toBeInstanceOf(GlobalSearchUseCase);

    const repos = moduleRef.get<ISearchableRepository[]>(ISearchableRepository as never);
    expect(repos).toHaveLength(7);
  });
});
