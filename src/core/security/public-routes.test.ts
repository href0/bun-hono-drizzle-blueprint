import { describe, expect, it } from 'bun:test';
import { isPublicRoute, type PublicRoute } from './public-routes';

describe('isPublicRoute', () => {
  const routes: readonly PublicRoute[] = [
    { method: 'POST', path: '/sessions' },
    { method: 'GET', path: '/status/:code' },
  ];

  it('matches by method and path', () => {
    expect(isPublicRoute(routes, 'POST', '/sessions')).toBe(true);
    expect(isPublicRoute(routes, 'GET', '/sessions')).toBe(false);
    expect(isPublicRoute(routes, 'POST', '/sessions-all')).toBe(false);
    expect(isPublicRoute(routes, 'POST', '/sessions/mine')).toBe(false);
    expect(isPublicRoute(routes, 'GET', '/status/a')).toBe(true);
    expect(isPublicRoute(routes, 'GET', '/status')).toBe(false);
  });

  it('a public GET is public for HEAD too, nothing else', () => {
    expect(isPublicRoute(routes, 'HEAD', '/status/a')).toBe(true);
    expect(isPublicRoute(routes, 'POST', '/status/a')).toBe(false);
    expect(isPublicRoute(routes, 'HEAD', '/sessions')).toBe(false);
  });

  it('nothing is public without a list', () => {
    expect(isPublicRoute([], 'POST', '/sessions')).toBe(false);
  });
});
