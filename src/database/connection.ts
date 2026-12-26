import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { databaseConfig } from '../config/platform';
import * as schema from './schema';

export const sqlClient = postgres(databaseConfig.DATABASE_URL, {
  max: databaseConfig.DB_MAX_CONNECTIONS,
  idle_timeout: databaseConfig.DB_IDLE_TIMEOUT_SECONDS,
  connect_timeout: 10,
  // After a full pool is lost under load every waiting query opens a connection, and each one that
  // fails counts as an attempt. Until the next attempt the driver refuses all queries: its own pause
  // is then 10 to 20 seconds (D126).
  backoff: (attempts) => Math.min(3 ** attempts / 100, 1), // seconds
  // Session time zone UTC (D13): server-side now(), date_trunc and timestamptz-to-text casts
  // never depend on the database server's configured zone.
  connection: { timezone: 'UTC' }, // GUC names are case-insensitive (TimeZone)
});

export const db = drizzle(sqlClient, { schema });
export type DrizzleDatabase = typeof db;
