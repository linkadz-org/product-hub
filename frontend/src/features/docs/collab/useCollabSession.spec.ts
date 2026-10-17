import { describe, expect, it } from 'vitest';
import { isReadOnlyScope, isWriteRevoked } from './useCollabSession';

describe('isReadOnlyScope', () => {
  // The collab server closes a socket whose role just lost `doc.write`; the
  // provider reconnects and is granted "readonly". That is the page's only
  // signal that typing has stopped being saved.
  it('reads the scope the server grants on (re)connect', () => {
    expect(isReadOnlyScope('readonly')).toBe(true);
    expect(isReadOnlyScope('read-write')).toBe(false);
    expect(isReadOnlyScope(undefined)).toBe(false);
  });
});

describe('isWriteRevoked', () => {
  // The server closes only this page's channel (the socket is shared), so the
  // provider never re-authenticates — the close reason is the signal.
  it('recognises the collab server\'s close reason for a revoked doc.write', () => {
    expect(isWriteRevoked('write-revoked')).toBe(true);
    expect(isWriteRevoked('Reset Connection')).toBe(false);
    expect(isWriteRevoked(undefined)).toBe(false);
  });
});
