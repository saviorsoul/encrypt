import type { Middleware } from 'koa';
import { API_PATH } from '@/config.js';
import {
  isAuthOnlyApiRoute,
  isPublicApiRoute,
} from '@/routes/apiRouteAccess.js';

/** Apply registered-user check to protected /api routes (after authenticate). */
export function registeredApiUnlessPublic(
  requireRegistered: Middleware,
): Middleware {
  return async (ctx, next) => {
    if (isPublicApiRoute(ctx.method, ctx.path)) {
      await next();
      return;
    }
    if (!ctx.path.startsWith(API_PATH)) {
      await next();
      return;
    }
    if (isAuthOnlyApiRoute(ctx.method, ctx.path)) {
      await next();
      return;
    }
    return requireRegistered(ctx, next);
  };
}
