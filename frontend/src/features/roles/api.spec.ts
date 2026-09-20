// `suggestRoleKey` mints the slug a duplicated role is filed under. The key is
// **permanent** — it is written onto every user document that holds the role
// and read back by every ops query — so the interesting cases are the ones
// where the suggestion is bad and nobody would notice: a name that slugs to
// nothing, a name longer than the column, and the collision chain.
//
// The rule itself lives on the backend's `RoleEntity` (`ROLE_KEY_INVALID`);
// this only has to produce something it accepts.
import { describe, expect, it } from 'vitest';
import { roleErrorMessage, suggestRoleKey } from './api';
import { ApiError } from '@/lib/api';

describe('suggestRoleKey — slugging', () => {
  it('lowercases and hyphenates a plain name', () => {
    expect(suggestRoleKey('QA Lead', [])).toBe('qa-lead');
  });

  it('drops punctuation and collapses runs of separators', () => {
    expect(suggestRoleKey('  Product //  Owner!!  ', [])).toBe('product-owner');
  });

  it('falls back to "role" for a name with no ASCII letters — e.g. Korean', () => {
    // 제품 책임자 slugs to nothing at all. This is why the generated key is
    // shown as an editable field: a Korean workspace would otherwise fill up
    // with role, role-2, role-3 permanently.
    expect(suggestRoleKey('제품 책임자', [])).toBe('role');
  });

  it('falls back for a name of digits — a key must start with a letter', () => {
    // `RoleEntity` rejects `2026` outright, so suggesting it would hand the
    // admin a key that can only fail on Save.
    expect(suggestRoleKey('2026', [])).toBe('role');
  });

  it('falls back for a one-character name — a key is at least two', () => {
    expect(suggestRoleKey('A', [])).toBe('role');
  });

  it('slices a long name to 28 characters, leaving room for a suffix', () => {
    const name = 'A'.repeat(40);
    const key = suggestRoleKey(name, []);
    expect(key).toHaveLength(28);
    expect(key).toBe('a'.repeat(28));
  });

  it('never leaves a trailing hyphen after the slice', () => {
    // The 29th character is the space, so a naive slice would end in `-`.
    const key = suggestRoleKey(`${'b'.repeat(28)} tail`, []);
    expect(key).toBe('b'.repeat(28));
    expect(key.endsWith('-')).toBe(false);
  });
});

describe('suggestRoleKey — collisions', () => {
  it('leaves a free key alone', () => {
    expect(suggestRoleKey('Tester', ['admin', 'guest'])).toBe('tester');
  });

  it('steps to -2 on the first collision', () => {
    expect(suggestRoleKey('Tester', ['tester'])).toBe('tester-2');
  });

  it('walks the chain to the first free number', () => {
    const taken = ['tester', 'tester-2', 'tester-3', 'tester-4'];
    expect(suggestRoleKey('Tester', taken)).toBe('tester-5');
  });

  it('reaches -99 before giving up on numbers', () => {
    const taken = ['tester', ...Array.from({ length: 97 }, (_, i) => `tester-${i + 2}`)];
    expect(taken).toContain('tester-98');
    expect(suggestRoleKey('Tester', taken)).toBe('tester-99');
  });

  it('falls back to a base36 timestamp tail once -2..-99 are all taken', () => {
    const taken = ['tester', ...Array.from({ length: 98 }, (_, i) => `tester-${i + 2}`)];
    const key = suggestRoleKey('Tester', taken);
    expect(taken).toContain('tester-99');
    expect(taken).not.toContain(key);
    expect(key.startsWith('tester-')).toBe(true);
    // The backend's `key` column stops at 32.
    expect(key.length).toBeLessThanOrEqual(32);
  });

  it('keeps the fallback inside 32 characters for a long base', () => {
    const base = 'c'.repeat(28);
    const taken = [base, ...Array.from({ length: 98 }, (_, i) => `${base}-${i + 2}`)];
    expect(suggestRoleKey('C'.repeat(40), taken).length).toBeLessThanOrEqual(32);
  });
});

describe('roleErrorMessage', () => {
  it('words a code it knows in the workspace language', () => {
    expect(roleErrorMessage(new ApiError('whatever the server said', 'ROLE_KEY_TAKEN'))).toBe(
      'A role with this key already exists.',
    );
  });

  it('words ROLE_KEY_INVALID — reachable now the key is typeable', () => {
    expect(roleErrorMessage(new ApiError('nope', 'ROLE_KEY_INVALID'))).toContain(
      'lowercase letters',
    );
  });

  it("falls back to the server's own sentence for a code it does not know", () => {
    expect(roleErrorMessage(new ApiError('Something else', 'WHO_KNOWS'))).toBe(
      'Something else',
    );
  });

  it('falls back to a generic message for a non-API failure', () => {
    expect(roleErrorMessage(new Error('offline'))).toBe("Couldn't save this role.");
  });
});
