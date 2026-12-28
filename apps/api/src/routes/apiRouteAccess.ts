import { API_PATH } from '@/config.js';
import {
  isAuthOnlyPostFriendInvitationAccept,
  isPublicGetFriendInvitation,
} from '@/routes/friendInvitationRouteAccess.js';

const PUBLIC_API_ROUTES: Array<{ method: string; path: string }> = [
  { method: 'GET', path: `${API_PATH}/health` },
  { method: 'POST', path: `${API_PATH}/auth/challenge` },
];

const AUTH_ONLY_API_ROUTES: Array<{ method: string; path: string }> = [
  { method: 'POST', path: `${API_PATH}/account/keys` },
];

/** Public routes skip both authentication and the registered-user gate. */
export function isPublicApiRoute(method: string, path: string): boolean {
  if (
    PUBLIC_API_ROUTES.some(
      (route) => route.method === method && route.path === path,
    )
  ) {
    return true;
  }

  return isPublicGetFriendInvitation(method, path);
}

/** Authenticated routes that skip the registered-user gate. */
export function isAuthOnlyApiRoute(method: string, path: string): boolean {
  if (
    AUTH_ONLY_API_ROUTES.some(
      (route) => route.method === method && route.path === path,
    )
  ) {
    return true;
  }

  return isAuthOnlyPostFriendInvitationAccept(method, path);
}
