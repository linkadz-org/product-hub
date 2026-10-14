import { describe, expect, it } from 'vitest';
import { friendlyErrorMessage } from './errorMessages';

// QA 2026-10-14 (M3): Guest filled in a whole bug and was told
// "Missing permission: issue.write" — a sentence for a developer, not a user.
describe('friendlyErrorMessage', () => {
  it('words a permission denial for a person, without the identifier', () => {
    const msg = friendlyErrorMessage('PERMISSION_DENIED', 'Missing permission: issue.write');
    expect(msg).not.toContain('issue.write');
    expect(msg).toMatch(/role/i);
  });

  it('explains why a kind the caller cannot read cannot be created', () => {
    const msg = friendlyErrorMessage('ISSUE_KIND_NOT_READABLE', 'server text');
    expect(msg).not.toBe('server text');
    expect(msg).toMatch(/view/i);
  });

  it('passes every other message through untouched', () => {
    expect(friendlyErrorMessage('ROLE_KEY_TAKEN', 'A role with this key already exists.')).toBe(
      'A role with this key already exists.',
    );
    expect(friendlyErrorMessage(undefined, 'Request failed')).toBe('Request failed');
  });
});
