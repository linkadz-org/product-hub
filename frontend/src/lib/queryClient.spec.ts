import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { shouldRetry } from './queryClient';

// QA 2026-10-14 (L4): opening an issue you may not read sat on a skeleton for
// seconds before "not found" — the 404 was retried. A 4xx is the server's
// answer, not a hiccup; asking again cannot change it.
describe('shouldRetry', () => {
  it('does not retry a client error such as 404 or 403', () => {
    expect(shouldRetry(0, new ApiError('Issue not found', undefined, 404))).toBe(false);
    expect(shouldRetry(0, new ApiError('Forbidden', 'PERMISSION_DENIED', 403))).toBe(false);
  });

  it('retries a server or network failure once', () => {
    expect(shouldRetry(0, new ApiError('Bad gateway', undefined, 502))).toBe(true);
    expect(shouldRetry(0, new Error('Network Error'))).toBe(true);
    expect(shouldRetry(1, new Error('Network Error'))).toBe(false);
  });
});
