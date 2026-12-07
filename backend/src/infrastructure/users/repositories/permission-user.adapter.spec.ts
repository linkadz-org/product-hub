import { PermissionUserAdapter } from './permission-user.adapter';

/**
 * Offboarding.
 *
 * Until this, cutting someone off had exactly two shapes, both bad:
 * `DELETE /users/:id` is a hard delete (`findByIdAndDelete`, no tombstone), so
 * every comment and issue they authored starts pointing at a user who no
 * longer exists; or demote them to Guest, which still reads every doc,
 * roadmap, report and issue in the workspace.
 *
 * `isActive` is the third option, and it needs exactly one choke point to
 * work: this adapter. `findRoleKey` returning null is already the resolver's
 * fail-closed branch — "no role key for user → denying all" — so a suspended
 * user is refused by every gated route without a second check anywhere. The
 * port's own contract has said so since it was written: "the user's role key,
 * or null when the user is gone **or deactivated**".
 *
 * These assert the *filter*, which is the behaviour: a query that forgets
 * `isActive` returns a role key for a suspended user and the whole feature is
 * cosmetic.
 */
describe('PermissionUserAdapter excludes suspended users', () => {
  function adapter() {
    const lean = jest.fn().mockReturnValue({ exec: jest.fn(async () => ({ role: 'admin' })) });
    const select = jest.fn().mockReturnValue({ lean });
    const findOne = jest.fn().mockReturnValue({ select });
    const countDocuments = jest.fn().mockReturnValue({ exec: jest.fn(async () => 3) });
    const updateMany = jest.fn().mockReturnValue({ exec: jest.fn(async () => undefined) });
    const model = { findOne, countDocuments, updateMany };
    return { subject: new PermissionUserAdapter(model as never), findOne, countDocuments, updateMany };
  }

  it('resolves a role key only for a user who is not suspended', async () => {
    const { subject, findOne } = adapter();
    await subject.findRoleKey('t1', 'u1');
    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'u1', tenantId: 't1', isActive: { $ne: false } }),
    );
  });

  /**
   * `$ne: false` rather than `true`: every user document written before this
   * field existed has no `isActive` at all, and `{ isActive: true }` would
   * match none of them — locking out every existing user on deploy.
   */
  it('treats a document with no isActive field as active', async () => {
    const { subject, findOne } = adapter();
    await subject.findRoleKey('t1', 'u1');
    const filter = findOne.mock.calls[0]?.[0];
    expect(filter.isActive).toEqual({ $ne: false });
    expect(filter.isActive).not.toBe(true);
  });

  /**
   * The last-admin invariant counts holders of a role to decide whether anyone
   * can still reach Settings. A suspended holder cannot, so counting them
   * would let the last active admin be suspended and lock the workspace out of
   * its own settings — the exact lockout `hasSurvivingAdmin` exists to prevent.
   */
  it('counts only active holders of a role', async () => {
    const { subject, countDocuments } = adapter();
    await subject.countByRoleKey('t1', 'admin');
    expect(countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', role: 'admin', isActive: { $ne: false } }),
    );
  });

  it('still denies all when the user is missing entirely', async () => {
    const lean = jest.fn().mockReturnValue({ exec: jest.fn(async () => null) });
    const model = {
      findOne: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean }) }),
    };
    const subject = new PermissionUserAdapter(model as never);
    await expect(subject.findRoleKey('t1', 'gone')).resolves.toBeNull();
  });

  it('refuses a lookup with no tenant or user, without touching the database', async () => {
    const { subject, findOne } = adapter();
    await expect(subject.findRoleKey('', 'u1')).resolves.toBeNull();
    await expect(subject.findRoleKey('t1', '')).resolves.toBeNull();
    expect(findOne).not.toHaveBeenCalled();
  });

  /**
   * Reassignment moves a role's members when the role is deleted. A suspended
   * member still holds the key, and leaving them on a key that no longer
   * exists would mean they resolve to nothing if they are ever reactivated —
   * a silent lockout surfacing weeks later.
   */
  it('reassigns suspended members too, so no one is left on a deleted key', async () => {
    const { subject, updateMany } = adapter();
    await subject.reassignRole('t1', 'old', 'new');
    const filter = updateMany.mock.calls[0]?.[0];
    expect(filter).toEqual({ tenantId: 't1', role: 'old' });
    expect(filter.isActive).toBeUndefined();
  });
});
