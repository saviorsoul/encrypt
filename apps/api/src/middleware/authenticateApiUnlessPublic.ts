import type { Middleware } from 'koa';
import { API_PATH } from '@/config.js';
import { isPublicApiRoute } from '@/routes/apiRouteAccess.js';

/** Apply authentication to all /api routes except health. */
export function authenticateApiUnlessPublic(auth: Middleware): Middleware {
  return async (ctx, next) => {
    if (isPublicApiRoute(ctx.method, ctx.path)) {
      await next();
      return;
    }
    if (!ctx.path.startsWith(API_PATH)) {
      await next();
      return;
    }
    return auth(ctx, next);
  };
}
