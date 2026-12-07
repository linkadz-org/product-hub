import { describe, expect, it } from 'vitest';
import { parentFieldState } from './parentField';

describe('parentFieldState', () => {
  it('shows a parent the viewer can read', () => {
    expect(parentFieldState({ parentId: 'p1', parentShortId: 'ENG-1', canWrite: true })).toEqual({
      kind: 'shown',
      editable: true,
      clearable: true,
    });
  });

  it('offers to set one when there is none', () => {
    expect(parentFieldState({ parentId: '', parentShortId: '', canWrite: true })).toEqual({
      kind: 'none',
      editable: true,
      clearable: false,
    });
  });

  // A task under a bug the viewer may not read comes back with the parent's id
  // but no ref. Saying "Set parent" with a remove button beside it read as "no
  // parent yet" and invited detaching it from a bug they cannot see.
  it('says a hidden parent exists, and offers neither change nor removal', () => {
    expect(parentFieldState({ parentId: 'p1', parentShortId: '', canWrite: true })).toEqual({
      kind: 'hidden',
      editable: false,
      clearable: false,
    });
  });

  it('is read-only for a viewer who cannot write', () => {
    expect(parentFieldState({ parentId: 'p1', parentShortId: 'ENG-1', canWrite: false })).toEqual({
      kind: 'shown',
      editable: false,
      clearable: false,
    });
  });
});
