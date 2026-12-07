import { INestApplication, Logger, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_PATH, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { AUTHENTICATED_ONLY_KEY } from '@core/decorators/authenticated-only.decorator';
import { IS_PUBLIC_KEY } from '@core/decorators/public.decorator';
import { REQUIRES_ANY_KEY } from '@core/decorators/requires-any.decorator';
import { REQUIRES_KEY } from '@core/decorators/requires.decorator';
import { isProductionNodeEnv } from '@shared/utils/dotenv';

const logger = new Logger('RouteAccess');

/**
 * Thrown to stop the boot when the route scan finds a declaration gap (or is
 * itself untrustworthy) outside production. A named class so the outer
 * `try/catch` — which exists to keep a *broken scan* from blocking boot — can
 * tell this deliberate failure apart from an accidental one and rethrow it
 * instead of logging it away.
 */
export class RouteAccessGapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RouteAccessGapError';
  }
}

export interface RouteAccess {
  requires?: string[];
  /** `@RequiresAny(...)` — holding any one of these admits the caller. */
  requiresAny?: string[];
  isPublic?: boolean;
  authenticatedOnly?: boolean;
}

export interface RouteRef {
  method: string;
  path: string;
  access: RouteAccess;
}

/**
 * Whether a route has declared *any* access control — `@Requires`,
 * `@RequiresAny`, `@AuthenticatedOnly` or `@Public`. An empty array from
 * either permission decorator (called with no arguments) counts the same as
 * absent: it grants nothing, so it must not read as "declared".
 *
 * Pure — takes plain data, no `app`, no framework. See
 * `assert-route-access.spec.ts` for the cases this satisfies.
 */
export function isRouteDeclared(access: RouteAccess): boolean {
  return access.isPublic === true
    || (access.requires?.length ?? 0) > 0
    || (access.requiresAny?.length ?? 0) > 0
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
 * method into a {@link RouteRef}, reading the access decorators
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
 * True when a declaration gap must stop the boot. Outside production a gap is
 * a developer's missing decorator, caught seconds after they wrote it, and
 * refusing to start is the cheapest possible feedback. In production the same
 * gap is already deployed, and refusing to start turns one unreachable route
 * into a total outage for every other route in the app — strictly worse than
 * serving the app with `PermissionGuard` denying that one route.
 *
 * "Production" is whatever {@link isProductionNodeEnv} says it is — this repo
 * supports both `NODE_ENV=prod` (what `config/example.env.prod` ships) and
 * `NODE_ENV=production`, so the carve-out must never be keyed on one literal.
 *
 * Pure. See `assert-route-access.spec.ts`.
 */
export const shouldFailBootOnGaps = (nodeEnv: string | undefined): boolean =>
  !isProductionNodeEnv(nodeEnv);

/**
 * Boot-time check that every route declares `@Requires`, `@RequiresAny`,
 * `@AuthenticatedOnly` or `@Public` — the declarations `PermissionGuard`
 * decides on before its now deny-by-default fallback.
 *
 * **Fatal outside production** (see {@link shouldFailBootOnGaps}): a gap means
 * a route nobody can call, and a developer should learn that at boot rather
 * than from a 403 in a support ticket. `main.ts` calls `bootstrap()` with no
 * `.catch()`, so the throw surfaces as an unhandled rejection and the process
 * never reaches `app.listen()`.
 *
 * **Never fatal in production**: the gap is logged at `error` with every
 * offending route named, and the app boots and serves. The guard still denies
 * the undeclared routes, so nothing is left open; declining to boot would only
 * add an outage on top of that.
 *
 * A single unreadable controller is already handled inside `enumerateRoutes`
 * without losing the rest of the report; this outer `try/catch` is the
 * last-resort fallback for a failure in the walk itself (e.g.
 * `app.get(ModulesContainer)` throwing) — deliberately logged with different
 * wording, and deliberately non-fatal even outside production, since "the scan
 * crashed" is not evidence of a gap and must not be turned into one.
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
      const message =
        `route-access scan only found ${routes.length} route(s) — expected at least `
        + `${EXPECTED_ROUTE_FLOOR}. The scan itself is untrustworthy, not the app: `
        + 'treat this as a broken check, not a clean result, and fix enumerateRoutes '
        + 'before trusting its report.';
      logger.error(message);
      // A broken scan is exactly as dangerous as a gap now that the guard
      // denies by default: "0 gaps" from a scan that found nothing is a
      // false all-clear. Fail the boot for it outside production too.
      if (shouldFailBootOnGaps(process.env['NODE_ENV'])) {
        throw new RouteAccessGapError(message);
      }
      return;
    }

    const gaps = collectUndeclaredRoutes(routes);

    for (const gap of gaps) {
      logger.error(`${gap.method} ${gap.path} declares no @Requires, @RequiresAny, `
        + '@AuthenticatedOnly or @Public — PermissionGuard will deny every caller');
    }
    const summary = `${gaps.length} of ${routes.length} route(s) declare no access control`;
    // A clean result (0 gaps) is the steady state the deny-by-default guard
    // depends on — logging it at `warn` trains people to ignore the one line
    // that matters.
    if (gaps.length === 0) {
      logger.log(summary);
      return;
    }
    logger.error(summary);
    if (shouldFailBootOnGaps(process.env['NODE_ENV'])) {
      throw new RouteAccessGapError(
        `${summary}. PermissionGuard denies by default, so each of these routes is `
        + 'unreachable. Declare access on every route listed above, then boot again.',
      );
    }
  } catch (err) {
    // Rethrow our own fail-the-boot error — the `try` is here to stop a broken
    // *scan* from blocking boot, not to swallow the deliberate failure above.
    if (err instanceof RouteAccessGapError) {
      throw err;
    }
    logger.error(
      'route-access check failed to run at all — skipping the whole report, not blocking boot.',
      err instanceof Error ? err.stack : String(err),
    );
  }
}
