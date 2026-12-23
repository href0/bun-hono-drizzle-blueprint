import { describe, expect, it } from 'bun:test';
import { AUTH_PUBLIC_ROUTES } from './auth.routes';

describe('AUTH_PUBLIC_ROUTES', () => {
  it('holds only the token-issuing / cookie endpoints (keep this list short)', () => {
    expect(AUTH_PUBLIC_ROUTES.map((route) => `${route.method} ${route.path}`)).toEqual([
      'POST /auth/login',
      'POST /auth/refresh',
      'POST /auth/logout',
      'POST /auth/register',
    ]);
  });
});
