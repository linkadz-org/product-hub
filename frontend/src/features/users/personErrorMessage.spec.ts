import { describe, expect, it } from 'vitest';
import { t } from '@/i18n';
import { ApiError } from '@/lib/api';
import { personErrorMessage } from './api';

// The reach rule answers with raw permission keys; People shows what it means.
describe('personErrorMessage', () => {
  it('says the person is out of reach, not which keys were missing', () => {
    const err = new ApiError('You cannot manage someone… settings.manage, …', 'ROLE_OUT_OF_REACH', 400);
    expect(personErrorMessage(err, 'people.suspendFailed')).toBe(t('people.error.outOfReach'));
  });

  it('names a role you cannot hand out, and your own role', () => {
    expect(personErrorMessage(new ApiError('x', 'ROLE_ESCALATION', 400), 'people.inviteFailed')).toBe(
      t('people.error.escalation'),
    );
    expect(personErrorMessage(new ApiError('x', 'ROLE_SELF_CHANGE', 400), 'people.updateFailed')).toBe(
      t('people.error.selfRole'),
    );
  });

  it('keeps any other server message, and falls back when there is none', () => {
    expect(personErrorMessage(new ApiError('User not found', undefined, 404), 'people.deleteFailed')).toBe(
      'User not found',
    );
    expect(personErrorMessage(new Error('boom'), 'people.deleteFailed')).toBe(t('people.deleteFailed'));
  });
});
