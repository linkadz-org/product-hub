import { INestApplication, Logger, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_PATH, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { AUTHENTICATED_ONLY_KEY } from '@core/decorators/authenticated-only.decorator';
import { IS_PUBLIC_KEY } from '@core/decorators/public.decorator';
import { REQUIRES_ANY_KEY } from '@core/decorators/requires-any.decorator';
import { REQUIRES_KEY } from '@core/decorators/requires.decorator';
import { ROLES_KEY } from '@core/decorators/roles.decorator';

const logger = new Logger('RouteAccess');

export interface RouteAccess {
  requires?: string[];
  /** `@RequiresAny(...)` — holding any one of these admits the caller. */
  requiresAny?: string[];
  roles?: string[];
  isPublic?: boolean;
  authenticatedOnly?: boolean;
}

export interface RouteRef {
  method: string;
  path: string;
  access: RouteAccess;
}

/**
 * Whether a route has declared *any* access control — `@Requires`, legacy
 * `@Roles`, or `@Public`. An empty array from either decorator (called with
 * no arguments) counts the same as absent: it grants nothing, so it must not
 * read as "declared".
 *
 * Pure — takes plain data, no `app`, no framework. See
 * `assert-route-access.spec.ts` for the cases this satisfies.
 */
export function isRouteDeclared(access: RouteAccess): boolean {
  return access.isPublic === true
    || (access.requires?.length ?? 0) > 0
    || (access.requiresAny?.length ?? 0) > 0
    || (access.roles?.length ?? 0) > 0
    || access.authenticatedOnly === true;
}

/** Every route in `routes` that fails {@link isRouteDeclared}. Pure. */
export const collectUndeclaredRoutes = (routes: RouteRef[]): RouteRef[] =>
  routes.filter((r) => !isRouteDeclared(r.access));

/**
 * A floor well below the real route count (currently ~199), used to catch a
 * scan that silently found almost nothing — every per-controller `try`
 * catching, or `METHOD_METADATA`/`enumerateRoutes` breaking under a Nest
 * version bump. When `routes.length` is under this, `gaps.length === 0` is
 * not "clean", it's "the scan barely ran": see {@link reportRouteAccessGaps}.
 */
export const EXPECTED_ROUTE_FLOOR = 50;

/**
 * True when `routeCount` is implausibly low for a real scan — the signal
 * that `enumerateRoutes` itself broke rather than the app having few routes.
 * Pure. See `assert-route-access.spec.ts`.
 */
export const isScanUntrustworthy = (routeCount: number): boolean =>
  routeCount < EXPECTED_ROUTE_FLOOR;

/**
 * Nest stores a `PATH_METADATA`/`MODULE_PATH` value as either a bare string
 * or an array of aliases (`@Controller(['a', 'b'])` registers the same
 * handler under both); the report only needs one representative segment per
 * layer, so this takes the first. A missing value (no metadata set) reads
 * as `'/'`, matching the default Nest itself assigns to an undecorated
 * `@Controller()`/`@Get()`.
 *
 * Pure — plain data in, string out. See `assert-route-access.spec.ts`.
 */
export const firstPathSegment = (path: unknown): string =>
  (Array.isArray(path) ? path[0] : (path as string | undefined)) ?? '/';

/**
 * Joins module/controller/method path segments into one reported path,
 * collapsing the doubled and leading/trailing slashes that a `'/'` default
 * segment (or an already-slashed segment) would otherwise leave behind.
 *
 * Pure — plain strings in, string out. See `assert-route-access.spec.ts`.
 */
export const joinPath = (...segments: string[]): string =>
  `/v1/${segments.join('/')}`.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/v1';

/**
 * Thin adapter over Nest's router: projects every registered controller
 * method into a {@link RouteRef}, reading `@Requires`/`@Roles`/`@Public`
 * with a `Reflector` against `[handler, controllerClass]` — the same two
 * targets `PermissionGuard` reads. The declared/undeclared decision itself
 * lives entirely in `isRouteDeclared`; this function only ever branches on
 * *structure*, never on that decision: one `.filter()` separates route
 * handlers (decorated with `@Get`/`@Post`/...) from a controller's other
 * methods, and `firstPathSegment`/`joinPath` (their own pure, tested units)
 * each carry a little branching of their own to shape the reported path
 * string — never the verdict.
 *
 * Path segments are assembled from three metadata layers — module (set by
 * `RouterModule.register(...)`, e.g. `PresentationModule` mounting
 * `RoadmapsPresentationModule` at `roadmaps`), controller (`@Controller(...)`),
 * and method (`@Get(...)` etc.) — the same three Nest itself concatenates
 * when it registers the live route. Reported for readability only: this
 * check's verdict (declared vs. undeclared) never depends on the path string.
 *
 * One controller's metadata is read per iteration inside its own
 * `try/catch`: a controller this can't read (a `Scope.REQUEST` controller
 * whose `wrapper.instance` isn't populated before a request, say) is
 * skipped and logged, not allowed to blank out the other 190-odd routes'
 * worth of report. See `reportRouteAccessGaps` for the outer, whole-scan
 * fallback this backs up.
 */
export function enumerateRoutes(app: INestApplication): RouteRef[] {
  const modulesContainer = app.get(ModulesContainer);
  const reflector = app.get(Reflector);
  const metadataScanner = new MetadataScanner();
  const modulePathKey = MODULE_PATH + modulesContainer.applicationId;

  return [...modulesContainer.values()].flatMap((module) => {
    const modulePath = firstPathSegment(Reflect.getMetadata(modulePathKey, module.metatype));

    return [...module.controllers.values()].flatMap((wrapper) => {
      try {
        const controllerClass = wrapper.metatype as new (...args: unknown[]) => unknown;
        const instance = wrapper.instance as Record<string, (...args: unknown[]) => unknown>;
        const prototype = Object.getPrototypeOf(instance) as object;
        const controllerPath = firstPathSegment(Reflect.getMetadata(PATH_METADATA, controllerClass));

        return metadataScanner
          .getAllMethodNames(prototype)
          .map((methodName) => prototype[methodName as keyof typeof prototype] as unknown as (
            ...args: unknown[]
          ) => unknown)
          .filter((handler) => Reflect.getMetadata(METHOD_METADATA, handler) !== undefined)
          .map((handler): RouteRef => ({
            method: RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod],
            path: joinPath(
              modulePath,
              controllerPath,
              firstPathSegment(Reflect.getMetadata(PATH_METADATA, handler)),
            ),
            access: {
              requires: reflector.getAllAndOverride<string[]>(REQUIRES_KEY, [handler, controllerClass]),
              requiresAny: reflector.getAllAndOverride<string[]>(REQUIRES_ANY_KEY, [
                handler,
                controllerClass,
              ]),
              roles: reflector.getAllAndOverride<string[]>(ROLES_KEY, [handler, controllerClass]),
              isPublic: reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, controllerClass]),
              authenticatedOnly: reflector.getAllAndOverride<boolean>(
                AUTHENTICATED_ONLY_KEY,
                [handler, controllerClass],
              ),
            },
          }));
      } catch (err) {
        logger.error(
          `route-access check could not read controller "${wrapper.name}" — skipping it, not the whole scan.`,
          err instanceof Error ? err.stack : String(err),
        );
        return [];
      }
    });
  });
}

/**
 * Boot-time report of every route that declares neither `@Requires`, nor
 * legacy `@Roles`, nor `@Public` — the same permissive default
 * `PermissionGuard`'s step 4 still allows. Report-only in Part 1: a later
 * change upgrades this to throw outside production.
 *
 * Never fatal — same shape as `reportIndexBuildFailures` /
 * `reportTenantsWithoutRoles`: `main.ts` calls `bootstrap()` with no
 * `.catch()`, so an error here must not stop `app.listen()` from being
 * reached. A single unreadable controller is already handled inside
 * `enumerateRoutes` without losing the rest of the report; this outer
 * `try/catch` is the last-resort fallback for a failure in the walk itself
 * (e.g. `app.get(ModulesContainer)` throwing) — deliberately logged with
 * different wording, since "the whole scan didn't run" is a materially
 * different, worse case than "one controller was skipped."
 */
export function reportRouteAccessGaps(app: INestApplication): void {
  try {
    const routes = enumerateRoutes(app);

    // A route count this far under the real ~199 means the scan itself is
    // broken (every controller's `try` caught, or Nest's metadata keys moved
    // under us) — not that the app suddenly has almost no routes. Reporting
    // "0 of 3 declare no access control" at `log` would look identical to a
    // healthy "0 of 199" and would sail straight through Part 2's planned
    // upgrade to throw on gaps, so this is a distinct, louder failure mode.
    if (isScanUntrustworthy(routes.length)) {
      logger.error(
        `route-access scan only found ${routes.length} route(s) — expected at least `
          + `${EXPECTED_ROUTE_FLOOR}. The scan itself is untrustworthy, not the app: `
          + 'treat this as a broken check, not a clean result, and fix enumerateRoutes '
          + 'before trusting its report.',
      );
      return;
    }

    const gaps = collectUndeclaredRoutes(routes);

    for (const gap of gaps) {
      logger.warn(`${gap.method} ${gap.path} declares no @Requires, @Roles, or @Public`);
    }
    const summary = `${gaps.length} of ${routes.length} route(s) declare no access control`;
    // A clean result (0 gaps) is the expected steady state Part 2 depends on —
    // logging it at `warn` trains people to ignore the one line that matters.
    if (gaps.length === 0) {
      logger.log(summary);
    } else {
      logger.warn(summary);
    }
  } catch (err) {
    logger.error(
      'route-access check failed to run at all — skipping the whole report, not blocking boot.',
      err instanceof Error ? err.stack : String(err),
    );
  }
}
