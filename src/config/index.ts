import { configLoader } from './load-config';

export * from './app.config';
export * from './auth.config';
export { hostTimeZone } from './env-source';
export * from './database.config';
export * from './demo-pay.config';
export * from './http.config';
export * from './jsonplaceholder.config';
// partner:start
export * from './partner.config';
// partner:end
export * from './redis.config';
export { builtInMessage } from './validation-messages';

// Runs after every group above and below: imports and re-exports are evaluated first.
configLoader.assertValid();
