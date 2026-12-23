import { describe, expect, it } from 'bun:test';
import {
  APP_ERROR_CODES,
  BadRequestError,
  ConflictError,
  createErrorRegistry,
  DEFINABLE_ERROR_STATUS,
  ERROR_CATALOG,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
  ServiceUnavailableError,
  TooManyRequestsError,
  UnauthorizedError,
  ValidationError,
  type ApiError,
  type ErrorCodeDefinition,
} from './index';

const MEANING = { id: 'Pesanan sudah dikirim', en: 'The order was shipped' };
const conflict: ErrorCodeDefinition = { type: 'CONFLICT', meaning: MEANING };

describe('createErrorRegistry (Unit)', () => {
  it('knows every platform code before anything is defined', () => {
    const registry = createErrorRegistry();
    expect(registry.codes()).toEqual(Object.values(APP_ERROR_CODES));
    expect(registry.entryOf(APP_ERROR_CODES.CONFLICT)).toEqual(
      ERROR_CATALOG[APP_ERROR_CODES.CONFLICT],
    );
    expect(registry.entryOf('ERR_ORDER_SHIPPED')).toBeUndefined();
  });

  it('returns ERR_<KEY> per key and records status, type and meaning', () => {
    const registry = createErrorRegistry();
    const codes = registry.define({
      ORDER_SHIPPED: conflict,
      ORDER_CLOSED: { type: 'FORBIDDEN', meaning: MEANING },
    });
    expect<string>(codes.ORDER_SHIPPED).toBe('ERR_ORDER_SHIPPED');
    expect(registry.entryOf(codes.ORDER_SHIPPED)).toEqual({
      status: 409,
      type: 'CONFLICT',
      meaning: MEANING,
    });
    expect(registry.entryOf(codes.ORDER_CLOSED)?.status).toBe(403);
  });

  it('lists defined codes after the platform ones, sorted: import order never shows', () => {
    const registry = createErrorRegistry();
    registry.define({ ZEBRA: conflict });
    registry.define({ ALPHA: conflict });
    expect(registry.codes().slice(-2)).toEqual(['ERR_ALPHA', 'ERR_ZEBRA']);
  });

  it('refuses a code that exists, in the platform or in another module', () => {
    const registry = createErrorRegistry();
    registry.define({ ORDER_SHIPPED: conflict });
    expect(() => registry.define({ ORDER_SHIPPED: conflict })).toThrow(
      'ERR_ORDER_SHIPPED is already defined',
    );
    expect(() => registry.define({ NOT_FOUND: conflict })).toThrow(
      'ERR_NOT_FOUND is already defined',
    );
  });

  it('refuses a malformed key and then defines none of the codes given with it', () => {
    const registry = createErrorRegistry();
    for (const key of ['orderShipped', 'ORDER__SHIPPED', '_ORDER', '1ORDER', '']) {
      expect(() => registry.define({ VALID: conflict, [key]: conflict })).toThrow(
        'must be UPPER_SNAKE_CASE',
      );
    }
    expect(registry.entryOf('ERR_VALID')).toBeUndefined();
  });

  it('gives each type the status its class really sends', () => {
    const thrown: Record<keyof typeof DEFINABLE_ERROR_STATUS, ApiError> = {
      VALIDATION_ERROR: new ValidationError(),
      BAD_REQUEST: new BadRequestError(),
      UNAUTHORIZED: new UnauthorizedError(),
      FORBIDDEN: new ForbiddenError(),
      NOT_FOUND: new NotFoundError(),
      CONFLICT: new ConflictError(),
      PAYLOAD_TOO_LARGE: new PayloadTooLargeError(),
      TOO_MANY_REQUESTS: new TooManyRequestsError(),
      SERVICE_UNAVAILABLE: new ServiceUnavailableError(),
    };
    for (const [type, error] of Object.entries(thrown)) {
      expect<string>(error.errorType).toBe(type);
      expect<number>(error.statusCode).toBe(
        DEFINABLE_ERROR_STATUS[type as keyof typeof DEFINABLE_ERROR_STATUS],
      );
    }
  });

  it('keeps any other string out of an error (compile time)', () => {
    // @ts-expect-error -- a literal is not a defined code
    expect(new ConflictError(undefined, { code: 'ERR_TYPO' }).statusCode).toBe(409);
    // @ts-expect-error -- the failure kind picks the code of an external error
    const external: ErrorCodeDefinition['type'] = 'EXTERNAL_SERVICE_ERROR';
    expect(external in DEFINABLE_ERROR_STATUS).toBe(false);
  });
});
