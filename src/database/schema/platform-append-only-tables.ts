/**
 * The platform's own record tables, each with the reason: its part of `APPEND_ONLY_TABLES`, the
 * list of the project (append-only-tables.ts, D105).
 */
export const PLATFORM_APPEND_ONLY_TABLES = {
  record_changes: 'audit trail: append-only, written in every audited transaction, partition-ready',
  webhook_events:
    'vendor webhook inbox: one row per (vendor, event_id), written once, never addressed by id',
} as const satisfies Readonly<Record<string, string>>;
