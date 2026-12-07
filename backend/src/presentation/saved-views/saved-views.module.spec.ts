import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import {
  CreateSavedViewUseCase,
  ListSavedViewsUseCase,
  UpdateSavedViewUseCase,
  DeleteSavedViewUseCase,
  ReorderSavedViewsUseCase,
} from '@application/saved-views/use-cases/saved-view.use-cases';
import { ISavedViewRepository } from '@application/saved-views/repositories/saved-view.repository';
import { SavedViewsPresentationModule } from './saved-views.module';

/**
 * There is no MongoDB in CI/dev for this task, so the only way to prove the DI
 * graph actually resolves — the `SavedView` model token matches what the
 * infra module registers, the repository binds to `ISavedViewRepository`, and
 * every use-case gets constructed — is to compile the real module graph here
 * with the Mongoose model stubbed out. A stub model is safe because the
 * repository constructor only stores the injected model; it never calls it
 * until a use-case runs.
 *
 * `PermissionResolver` reaches `SavedViewsController` from the `@Global()`
 * `PermissionModule` in the real app. Importing that module here would drag
 * in the `User` Mongoose model and the roles infrastructure, which is exactly
 * the live-connection dependency this spec exists to avoid — so a local
 * `@Global()` module supplies a **real** resolver over stub ports instead.
 * It resolves to the empty (fail-closed) set if anything ever calls it; the
 * authorization outcomes themselves are asserted in
 * `saved-view.permissions.spec.ts` and `test/capability-parity.spec.ts`.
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

describe('SavedViewsPresentationModule (DI graph)', () => {
  it('compiles without a live Mongo connection and resolves the saved-views use-cases', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [StubPermissionModule, SavedViewsPresentationModule],
    })
      .overrideProvider(getModelToken('SavedView'))
      .useValue({})
      .compile();

    expect(moduleRef.get(CreateSavedViewUseCase)).toBeInstanceOf(CreateSavedViewUseCase);
    expect(moduleRef.get(ListSavedViewsUseCase)).toBeInstanceOf(ListSavedViewsUseCase);
    expect(moduleRef.get(UpdateSavedViewUseCase)).toBeInstanceOf(UpdateSavedViewUseCase);
    expect(moduleRef.get(DeleteSavedViewUseCase)).toBeInstanceOf(DeleteSavedViewUseCase);
    expect(moduleRef.get(ReorderSavedViewsUseCase)).toBeInstanceOf(ReorderSavedViewsUseCase);

    const repo = moduleRef.get<ISavedViewRepository>(ISavedViewRepository as never);
    expect(repo).toBeDefined();
  });
});
