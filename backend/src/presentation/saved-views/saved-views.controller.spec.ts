import { ForbiddenException, HttpException } from '@nestjs/common';
import { Permission } from '@core/interfaces';
import { PermissionResolver } from '@application/permissions/permission-resolver.service';
import { EntityNotFoundException, ForbiddenDomainException, ValidationException } from '@core/exceptions';
import { Result } from '@shared/logic/result';
import {
  SAVED_VIEW_SHARE_FORBIDDEN,
  SAVED_VIEW_SHARE_FORBIDDEN_CODE,
} from '@application/saved-views/use-cases/saved-view.use-cases';
import { SavedViewsController } from './saved-views.controller';

/**
 * The HTTP shape of the `savedview.share` refusal (Task 11, Item B).
 *
 * The rule itself is unit-tested against the use-cases in
 * `saved-view.permissions.spec.ts`; what only the controller can prove is
 * that the refusal leaves as a **403 carrying a stable `code`** rather than
 * the 400 every other create failure gets — the Saved Views UI keys its
 * wording off that code, and `AllExceptionsFilter` copies it from the body
 * onto the response envelope.
 */
describe('SavedViewsController — savedview.share refusal over HTTP', () => {
  const auth = { tenantId: 't1', userId: 'u1' } as never;

  /** A real resolver over a stub role that holds only `savedview.write` —
   *  the custom role this whole item exists for. */
  const resolver = new PermissionResolver(
    { findRoleKey: async () => 'writer' } as never,
    { findByKey: async () => ({ permissions: [Permission.SAVEDVIEW_WRITE] }) } as never,
  );

  function controllerFor(failure: string) {
    const failing = { execute: async () => Result.fail(failure) };
    return new SavedViewsController(
      failing as never,
      failing as never,
      failing as never,
      failing as never,
      failing as never,
      resolver,
    );
  }

  const bodyOf = (err: HttpException) => err.getResponse() as { message: string; code?: string };

  it('POST → 403 kèm code ổn định, không phải 400', async () => {
    const c = controllerFor(SAVED_VIEW_SHARE_FORBIDDEN);
    const err = await c
      .create(auth, { name: 'Team view', shared: true } as never)
      .catch((e: HttpException) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as HttpException).getStatus()).toBe(403);
    expect(bodyOf(err as HttpException).code).toBe(SAVED_VIEW_SHARE_FORBIDDEN_CODE);
    // English message beside the code — the UI may render it verbatim.
    expect(bodyOf(err as HttpException).message).toBe(SAVED_VIEW_SHARE_FORBIDDEN);
  });

  it('PATCH → cùng 403 và cùng code', async () => {
    const c = controllerFor(SAVED_VIEW_SHARE_FORBIDDEN);
    const err = await c.update(auth, 'v1', { shared: true } as never).catch((e: HttpException) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(bodyOf(err as HttpException).code).toBe(SAVED_VIEW_SHARE_FORBIDDEN_CODE);
  });

  it('các thất bại khác vẫn giữ nguyên ánh xạ cũ', async () => {
    // 50-per-user cap on create → 400.
    const capped = controllerFor('Saved view limit reached');
    await expect(capped.create(auth, { name: 'x' } as never)).rejects.toBeInstanceOf(
      ValidationException,
    );
    // Ownership → 403 without a code (nothing for the UI to word).
    const forbidden = controllerFor('Forbidden');
    await expect(forbidden.update(auth, 'v1', {} as never)).rejects.toBeInstanceOf(
      ForbiddenDomainException,
    );
    const missing = controllerFor('Saved view not found');
    await expect(missing.update(auth, 'v1', {} as never)).rejects.toBeInstanceOf(
      EntityNotFoundException,
    );
  });
});
