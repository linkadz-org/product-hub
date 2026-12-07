import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activeUserFilter } from './permissions.js';

describe('activeUserFilter — the user lookup behind every permission read', () => {
  // The API's PermissionUserAdapter has always skipped a suspended account; this
  // reader did not, so a suspended person holding a still-valid token could open
  // a doc page in the realtime editor and write to it.
  it('matches active users only — a suspended account has no role here', () => {
    assert.deepEqual(activeUserFilter('t1', 'u1'), {
      _id: 'u1',
      tenantId: 't1',
      isActive: { $ne: false },
    });
  });
});
