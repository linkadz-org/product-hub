import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { ActivityLogPresentationModule } from './activity-log.module';
import { GetActivityUseCase } from '@application/audit-log/use-cases/get-activity.use-case';

/**
 * There is no MongoDB in CI/dev for this task, so the only way to prove the DI
 * graph actually resolves — GetActivityUseCase gets IAuditLogRepository,
 * IIssueRepository, IDocPageRepository, IRoadmapRepository and
 * IReportRepository (Task 17's related-history assembly) injected, and every
 * module in between exports what the next one needs — is to compile the real
 * module graph here with the Mongoose models it pulls in stubbed out. A stub
 * model is safe because the repository constructors only store the injected
 * model; they never call it until a query method runs.
 *
 * `PermissionResolver` reaches `ActivityLogController` from the `@Global()`
 * `PermissionModule` in the real app. Importing that module here would drag
 * in the `User` Mongoose model and the roles infrastructure — the very
 * live-connection dependency this spec exists to avoid — so a local
 * `@Global()` module supplies a **real** resolver over stub ports instead.
 * It resolves to the empty (fail-closed) set if anything calls it; the
 * authorization outcome itself is asserted in `test/capability-parity.spec.ts`
 * (row B12).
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

describe('ActivityLogPresentationModule (DI graph)', () => {
  it('compiles without a live Mongo connection and resolves GetActivityUseCase', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [StubPermissionModule, ActivityLogPresentationModule],
    })
      .overrideProvider(getModelToken('AuditLog'))
      .useValue({})
      .overrideProvider(getModelToken('Issue'))
      .useValue({})
      .overrideProvider(getModelToken('Doc'))
      .useValue({})
      .overrideProvider(getModelToken('DocPage'))
      .useValue({})
      .overrideProvider(getModelToken('DocPageVersion'))
      .useValue({})
      .overrideProvider(getModelToken('Roadmap'))
      .useValue({})
      .overrideProvider(getModelToken('Report'))
      .useValue({})
      .compile();

    const useCase = moduleRef.get(GetActivityUseCase);
    expect(useCase).toBeInstanceOf(GetActivityUseCase);
  });
});
