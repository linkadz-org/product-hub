import { apiRootOf, apiRootUrl } from './api-root-url';

describe('apiRootUrl', () => {
  it('cuts the request URL back to the versioned API root', () => {
    expect(
      apiRootUrl({
        headers: { host: 'localhost:3000' },
        protocol: 'http',
        originalUrl: '/v1/uploads/presign?x=1',
      }),
    ).toBe('http://localhost:3000/v1');
  });

  it('honours the proxy in front, which terminates TLS', () => {
    expect(
      apiRootUrl({
        headers: { host: 'api:3000', 'x-forwarded-host': 'app.acme.co', 'x-forwarded-proto': 'https' },
        protocol: 'http',
        originalUrl: '/v1/mcp/uploads/ticket/abc',
      }),
    ).toBe('https://app.acme.co/v1');
  });

  it('reads the root off an MCP session URL', () => {
    expect(apiRootOf('https://app.acme.co/v1/mcp')).toBe('https://app.acme.co/v1');
  });

  it('takes the first version segment, and the origin when there is none', () => {
    expect(apiRootOf('https://app.acme.co/v1/mcp/uploads/ticket/a/v2')).toBe('https://app.acme.co/v1');
    expect(apiRootOf('http://127.0.0.1:5000/mcp/uploads/ticket/x')).toBe('http://127.0.0.1:5000');
    expect(apiRootOf('https://acme.co/api/v1/uploads')).toBe('https://acme.co/api/v1');
  });
});
