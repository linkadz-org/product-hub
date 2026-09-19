import { INestApplication, Logger, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_PATH, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '@core/decorators/public.decorator';
import { REQUIRES_KEY } from '@core/decorators/requires.decorator';
import { ROLES_KEY } from '@core/decorators/roles.decorator';

const logger = new Logger('RouteAccess');

export interface RouteAccess {
  requires?: string[];
  roles?: string[];
  isPublic?: boolean;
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
    || (access.roles?.length ?? 0) > 0;
}

/** Every route in `routes` that fails {@link isRouteDeclared}. Pure. */
export const collectUndeclaredRoutes = (routes: RouteRef[]): RouteRef[] =>
  routes.filter((r) => !isRouteDeclared(r.access));

const firstPathSegment = (path: unknown): string =>
  (Array.isArray(path) ? path[0] : (path as string | undefined)) ?? '/';

const joinPath = (...segments: string[]): string =>
  `/v1/${segments.join('/')}`.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/v1';

/**
 * Thin adapter over Nest's router: projects every registered controller
 * method into a {@link RouteRef}, reading `@Requires`/`@Roles`/`@Public`
 * with a `Reflector` against `[handler, controllerClass]` — the same two
 * targets `PermissionGuard` reads. Deliberately branchless beyond the
 * structural filter that separates route handlers (decorated with
 * `@Get`/`@Post`/...) from a controller's other methods; the declared/
 * undeclared decision itself lives entirely in `isRouteDeclared`.
 *
 * Path segments are assembled from three metadata layers — module (set by
 * `RouterModule.register(...)`, e.g. `PresentationModule` mounting
 * `RoadmapsPresentationModule` at `roadmaps`), controller (`@Controller(...)`),
 * and method (`@Get(...)` etc.) — the same three Nest itself concatenates
 * when it registers the live route. Reported for readability only: this
 * check's verdict (declared vs. undeclared) never depends on the path string.
 */
export function enumerateRoutes(app: INestApplication): RouteRef[] {
  const modulesContainer = app.get(ModulesContainer);
  const reflector = app.get(Reflector);
  const metadataScanner = new MetadataScanner();
  const modulePathKey = MODULE_PATH + modulesContainer.applicationId;

  return [...modulesContainer.values()].flatMap((module) => {
    const modulePath = firstPathSegment(Reflect.getMetadata(modulePathKey, module.metatype));

    return [...module.controllers.values()].flatMap((wrapper) => {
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
            roles: reflector.getAllAndOverride<string[]>(ROLES_KEY, [handler, controllerClass]),
            isPublic: reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, controllerClass]),
          },
        }));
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
 * `.catch()`, so an error here (a router-internals shape Nest changed
 * underneath us, say) must not stop `app.listen()` from being reached.
 */
export function reportRouteAccessGaps(app: INestApplication): void {
  try {
    const routes = enumerateRoutes(app);
    const gaps = collectUndeclaredRoutes(routes);

    for (const gap of gaps) {
      logger.warn(`${gap.method} ${gap.path} declares no @Requires, @Roles, or @Public`);
    }
    logger.warn(`${gaps.length} of ${routes.length} route(s) declare no access control`);
  } catch (err) {
    logger.error(
      'route-access check failed to run — skipping, not blocking boot.',
      err instanceof Error ? err.stack : String(err),
    );
  }
}
