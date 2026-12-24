import { describe, expect, it } from 'bun:test';
import { runWithRequestContext, type Actor } from '../core/context/request-context';
import { InternalServerError } from '../core/errors';
import { asOneCondition, scopeUserId } from './row-scope';
import { asUser } from '../../test/helpers/signed-in';

const scopeAs = (actor: Actor): string =>
  runWithRequestContext(
    { requestId: 'req-scope', locale: 'en', clientIp: '127.0.0.1', actor },
    scopeUserId,
  );

describe('scopeUserId (D107)', () => {
  it('is the signed-in user of the request', async () => {
    expect(await asUser('user-1', () => Promise.resolve(scopeUserId()))).toBe('user-1');
  });

  it('refuses outside a request and for every caller that is not a signed-in user', () => {
    expect(() => scopeUserId()).toThrow(InternalServerError);
    // The actor's text is not proof: only authenticate() puts a user in the context.
    for (const actor of ['anonymous', 'system', 'webhook:demo', 'user:42'] as const) {
      expect(() => scopeAs(actor)).toThrow(InternalServerError);
    }
  });
});

describe('asOneCondition', () => {
  it('leaves a repository without a scope alone', () => {
    expect(asOneCondition(undefined)).toBeUndefined();
  });
});
