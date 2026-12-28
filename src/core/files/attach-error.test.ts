import { describe, expect, it } from 'bun:test';
import { attachError } from './attach-error';

describe('attachError (D131)', () => {
  it('a file that is not there for the caller is a 404 naming the id, a used one a 409', () => {
    expect(attachError('f1', 'not_found')).toMatchObject({
      statusCode: 404,
      message: "File with ID 'f1' not found",
    });
    expect(attachError('f1', 'already_attached')).toMatchObject({
      statusCode: 409,
      errorCode: 'ERR_FILE_ALREADY_ATTACHED',
    });
  });
});
