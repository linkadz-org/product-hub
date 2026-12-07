import { describe, expect, it } from 'vitest';
import { actionSource } from './actionSource';

// Creating a kind needs issue.write and that kind's read permission, so the
// palette offers each "create" command on its own gate — not one shared
// "can write" switch that offered New bug to a role that cannot read bugs.
describe('actionSource', () => {
  const ids = (canCreateTask: boolean, canCreateBug: boolean) =>
    actionSource({ canCreateTask, canCreateBug }).map((c) => c.id);

  it('offers both creates when both are allowed', () => {
    expect(ids(true, true)).toEqual(['create:task', 'create:bug']);
  });

  it('offers only New task to a role that cannot read bugs', () => {
    expect(ids(true, false)).toEqual(['create:task']);
  });

  it('offers only New bug to a role that cannot read tasks', () => {
    expect(ids(false, true)).toEqual(['create:bug']);
  });

  it('offers nothing to a read-only role', () => {
    expect(ids(false, false)).toEqual([]);
  });
});
