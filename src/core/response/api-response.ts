import { camelToSnakeCase } from '../../utils/case-converter.util';
import { toWireTime } from '../../utils/datetime.util';
import { getLocale } from '../context/request-context';
import { I18N_MESSAGES } from '../i18n/messages';
import { translate, type MessageInput } from '../i18n/translate';

export interface PaginationMeta {
  currentPage: number;
  perPage: number;
  totalItems: number;
  totalPages: number;
}

/** `meta` of a cursor list (D120): no total, counting it would read every row the list has. */
export interface CursorMeta {
  perPage: number;
  /** The `cursor` of the next page; `null` on the last one. */
  nextCursor: string | null;
}

export class ApiResponse<T = unknown> {
  public readonly success: boolean;

  constructor(
    public readonly data: T,
    public readonly message: MessageInput = I18N_MESSAGES.SUCCESS,
    public readonly statusCode: number = 200,
    public readonly meta?: PaginationMeta | CursorMeta,
  ) {
    this.success = statusCode < 400;
  }

  /**
   * Serializes to the snake_case envelope with the message in the request's language; time values
   * take their wire form (`toWireTime`: instants always `…T03:00:00.000Z`).
   */
  toJSON(): Record<string, unknown> {
    const transformedData = camelToSnakeCase(toWireTime(this.data));
    const transformedMeta = this.meta
      ? (camelToSnakeCase(this.meta) as Record<string, unknown>)
      : undefined;

    return {
      success: this.success,
      status_code: this.statusCode,
      message: translate(this.message, getLocale()),
      data: transformedData,
      ...(transformedMeta ? { meta: transformedMeta } : {}),
    };
  }
}
