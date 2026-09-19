import {
  collectUndeclaredRoutes,
  isRouteDeclared,
  RouteRef,
} from './assert-route-access';

const route = (path: string, access = {}): RouteRef =>
  ({ method: 'GET', path, access });

describe('isRouteDeclared', () => {
  it('accepts @Requires', () => {
    expect(isRouteDeclared({ requires: ['issue.read.task'] })).toBe(true);
  });

  it('accepts legacy @Roles', () => {
    expect(isRouteDeclared({ roles: ['admin'] })).toBe(true);
  });

  it('accepts @Public', () => {
    expect(isRouteDeclared({ isPublic: true })).toBe(true);
  });

  it('rejects when all three are absent', () => {
    expect(isRouteDeclared({})).toBe(false);
  });

  it('rejects an empty @Requires array — a decorator with no arguments', () => {
    expect(isRouteDeclared({ requires: [] })).toBe(false);
  });

  it('rejects an empty @Roles array', () => {
    expect(isRouteDeclared({ roles: [] })).toBe(false);
  });

  it('treats isPublic:false as not declared', () => {
    expect(isRouteDeclared({ isPublic: false })).toBe(false);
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
      route('/v1/issues', { roles: ['admin'] }),
      route('/v1/reactions/toggle'),
    ]);
    expect(gaps.map((g) => g.path))
      .toEqual(['/v1/uploads', '/v1/reactions/toggle']);
  });
});
