import { UrlBearingRequest, requestBaseUrl } from '@presentation/mcp/mcp-request-url';

/**
 * `https://host/v1/anything/else` → `https://host/v1`: the root a stored file URL
 * hangs off (`<root>/files/<key>`).
 *
 * From the request, like the MCP ticket URL, and for the same reason: the web app
 * and the API need not share a host (`APP_BASE_URL` names the web app), and the
 * request is what knows the proxy's public address.
 */
export function apiRootOf(url: string): string {
  // The *first* version segment — a later path piece (a ticket, a key) could
  // contain anything. No segment at all (an unversioned mount, as in a test app)
  // leaves the origin.
  const versioned = /^(https?:\/\/[^/]+(?:\/[^/]+)*?\/v\d+)(?:\/|$)/.exec(url);
  return versioned ? versioned[1] : new URL(url).origin;
}

export function apiRootUrl(req: UrlBearingRequest): string {
  return apiRootOf(requestBaseUrl(req, '/v1'));
}
