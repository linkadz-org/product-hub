export interface ParentFieldState {
  /** `hidden`: there is a parent, but the viewer may not read it (a bug, for a
   *  task-only role) — `GET /issues/:id` sends its id and no ref. */
  kind: 'shown' | 'none' | 'hidden';
  editable: boolean;
  clearable: boolean;
}

/**
 * What the Parent row may offer. A hidden parent is shown as such and left
 * alone: re-parenting or removing it would move the issue out from under work
 * the viewer can't see, and they couldn't tell what they had changed.
 */
export function parentFieldState({
  parentId,
  parentShortId,
  canWrite,
}: {
  parentId: string;
  parentShortId: string;
  canWrite: boolean;
}): ParentFieldState {
  if (parentId && !parentShortId) return { kind: 'hidden', editable: false, clearable: false };
  if (!parentId) return { kind: 'none', editable: canWrite, clearable: false };
  return { kind: 'shown', editable: canWrite, clearable: canWrite };
}
