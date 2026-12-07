import {
  collectUndeclaredRoutes,
  EXPECTED_ROUTE_FLOOR,
  firstPathSegment,
  isRouteDeclared,
  isScanUntrustworthy,
  joinPath,
  RouteRef,
  shouldFailBootOnGaps,
} from './assert-route-access';

const route = (path: string, access = {}): RouteRef =>
  ({ method: 'GET', path, access });

describe('isRouteDeclared', () => {
  it('accepts @Requires', () => {
    expect(isRouteDeclared({ requires: ['issue.read.task'] })).toBe(true);
  });

  it('accepts @Public', () => {
    expect(isRouteDeclared({ isPublic: true })).toBe(true);
  });

  it('rejects when every declaration is absent', () => {
    expect(isRouteDeclared({})).toBe(false);
  });

  it('rejects an empty @Requires array — a decorator with no arguments', () => {
    expect(isRouteDeclared({ requires: [] })).toBe(false);
  });

  it('treats isPublic:false as not declared', () => {
    expect(isRouteDeclared({ isPublic: false })).toBe(false);
  });

  it('accepts @RequiresAny — holding any one of the listed permissions admits', () => {
    expect(isRouteDeclared({ requiresAny: ['issue.read.task', 'issue.read.bug'] })).toBe(true);
  });

  it('rejects an empty @RequiresAny array — a decorator with no arguments', () => {
    expect(isRouteDeclared({ requiresAny: [] })).toBe(false);
  });

  it('accepts a handler declaring @AuthenticatedOnly', () => {
    expect(isRouteDeclared({ authenticatedOnly: true })).toBe(true);
  });

  it('treats authenticatedOnly:false as not declared', () => {
    expect(isRouteDeclared({ authenticatedOnly: false })).toBe(false);
  });
});

describe('collectUndeclaredRoutes', () => {
  it('returns nothing when every route is declared', () => {
    expect(collectUndeclaredRoutes([
      route('/v1/issues', { requires: ['issue.read.task'] }),
      route('/v1/auth/login', { isPublic: true }),
    ])).toEqual([]);
  });

  it('reports every gap, not just the first', () => {
    const gaps = collectUndeclaredRoutes([
      route('/v1/uploads'),
      route('/v1/issues', { requires: ['issue.read.task'] }),
      route('/v1/reactions/toggle'),
    ]);
    expect(gaps.map((g) => g.path))
      .toEqual(['/v1/uploads', '/v1/reactions/toggle']);
  });
});

describe('isScanUntrustworthy', () => {
  it('is untrustworthy when the scan finds far fewer routes than expected', () => {
    expect(isScanUntrustworthy(0)).toBe(true);
    expect(isScanUntrustworthy(3)).toBe(true);
    expect(isScanUntrustworthy(EXPECTED_ROUTE_FLOOR - 1)).toBe(true);
  });

  it('is trustworthy at or above the floor, well below the real ~199', () => {
    expect(isScanUntrustworthy(EXPECTED_ROUTE_FLOOR)).toBe(false);
    expect(isScanUntrustworthy(199)).toBe(false);
  });
});

describe('shouldFailBootOnGaps', () => {
  it('fails the boot outside production — a gap is a missing decorator, caught at once', () => {
    expect(shouldFailBootOnGaps('development')).toBe(true);
    expect(shouldFailBootOnGaps('test')).toBe(true);
    expect(shouldFailBootOnGaps(undefined)).toBe(true);
  });

  it('does NOT fail the boot in production — refusing to start would be a total outage', () => {
    expect(shouldFailBootOnGaps('production')).toBe(false);
  });

  it("treats the repo's own NODE_ENV=prod spelling as production too", () => {
    // config/example.env.prod ships `NODE_ENV=prod`, and getEnvFilePath() maps
    // both spellings to config/.env.prod — so both must get the carve-out.
    expect(shouldFailBootOnGaps('prod')).toBe(false);
  });
});

describe('firstPathSegment', () => {
  it('returns a bare string path as-is', () => {
    expect(firstPathSegment('roadmaps')).toBe('roadmaps');
  });

  it('takes the first alias from an array path', () => {
    expect(firstPathSegment(['roadmaps', 'backlog'])).toBe('roadmaps');
  });

  it('defaults a missing (undefined) path to "/"', () => {
    expect(firstPathSegment(undefined)).toBe('/');
  });

  it('preserves a path that already carries a leading slash', () => {
    expect(firstPathSegment('/roadmaps')).toBe('/roadmaps');
  });

  it('leaves an empty-string path as an empty string', () => {
    expect(firstPathSegment('')).toBe('');
  });
});

describe('joinPath', () => {
  it('joins plain segments under /v1', () => {
    expect(joinPath('roadmaps', 'items', 'list')).toBe('/v1/roadmaps/items/list');
  });

  it('collapses a double slash the segments would otherwise produce', () => {
    expect(joinPath('roadmaps/', '/items')).toBe('/v1/roadmaps/items');
  });

  it('collapses a leading-slash segment without leaving a double slash', () => {
    expect(joinPath('/health', '', '/')).toBe('/v1/health');
  });

  it('falls back to /v1 when every segment is empty', () => {
    expect(joinPath('', '', '')).toBe('/v1');
  });
});
