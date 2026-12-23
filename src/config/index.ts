import { configLoader } from './load-config';

export * from './platform-groups';
export * from './demo-pay.config';
export * from './jsonplaceholder.config';
// partner:start
export * from './partner.config';
// partner:end

// Runs after every group above, the platform's and the project's: one report (D88).
configLoader.assertValid();
