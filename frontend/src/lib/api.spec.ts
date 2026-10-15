import { describe, expect, it } from 'vitest';
import { api } from './api';

describe('api', () => {
  // Stored files are `<img src="…/v1/files/…">` behind a session cookie the API
  // sets; a cross-origin API (dev, or a separate API host) only gets to set it
  // when requests carry credentials.
  it('sends credentials, so the file-session cookie can be set', () => {
    expect(api.defaults.withCredentials).toBe(true);
  });
});
