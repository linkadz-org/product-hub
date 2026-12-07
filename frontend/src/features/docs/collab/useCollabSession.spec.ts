import { describe, expect, it } from 'vitest';
import { isAccessRevoked, isReadOnlyScope, isWriteRevoked } from './useCollabSession';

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

describe('isAccessRevoked', () => {
  // Suspended, or the role lost doc.read: the server closes the channel with
  // `access-revoked` instead of the default "Reset Connection", which the page
  // could not tell from a network blip — it kept showing "Live".
  it('recognises the collab server\'s close reason for a lost doc.read', () => {
    expect(isAccessRevoked('access-revoked')).toBe(true);
    expect(isAccessRevoked('write-revoked')).toBe(false);
    expect(isAccessRevoked('Reset Connection')).toBe(false);
    expect(isAccessRevoked(undefined)).toBe(false);
  });
});
