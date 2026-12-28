import { describe, expect, it } from 'vitest';
import {
  isAuthOnlyApiRoute,
  isPublicApiRoute,
} from '../routes/apiRouteAccess.js';

describe('apiRouteAccess', () => {
  it('classifies static public routes', () => {
    expect(isPublicApiRoute('GET', '/api/health')).toBe(true);
    expect(isPublicApiRoute('POST', '/api/auth/challenge')).toBe(true);
    expect(isPublicApiRoute('POST', '/api/health')).toBe(false);
  });

  it('classifies friend-invitation routes', () => {
    expect(isPublicApiRoute('GET', '/api/friend-invitations/token')).toBe(true);
    expect(
      isAuthOnlyApiRoute('POST', '/api/friend-invitations/abc/accept'),
    ).toBe(true);
  });

  it('keeps registration routes authenticated', () => {
    expect(isPublicApiRoute('POST', '/api/account/keys')).toBe(false);
    expect(isAuthOnlyApiRoute('POST', '/api/account/keys')).toBe(true);
    expect(isPublicApiRoute('POST', '/api/friend-invitations/abc/accept')).toBe(
      false,
    );
  });

  it('leaves protected routes to the gate', () => {
    expect(isPublicApiRoute('POST', '/api/messages')).toBe(false);
    expect(isAuthOnlyApiRoute('POST', '/api/messages')).toBe(false);
    expect(isPublicApiRoute('GET', '/api/inbox')).toBe(false);
    expect(isAuthOnlyApiRoute('GET', '/api/inbox')).toBe(false);
  });
});
