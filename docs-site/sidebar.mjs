// @ts-check
/**
 * Sidebar of the documentation portal. `sync-docs.ts` fails when a synced page is missing here or
 * a slug here has no source document, so a new standard can never be hidden from the menu.
 */
export const SIDEBAR = [
  {
    label: 'Overview',
    items: [
      { label: 'Architecture & Rule Index', slug: 'overview/architecture' },
      { label: 'Decisions & Backlog', slug: 'overview/decisions' },
      { label: 'Quick Start', slug: 'overview/quickstart' },
    ],
  },
  {
    label: 'Getting Started',
    items: [
      { label: 'Project Structure', slug: 'standards/structure' },
      { label: 'Project Setup', slug: 'standards/project-setup' },
      { label: 'Configuration & Environment', slug: 'standards/configuration' },
      { label: 'Bootstrap Pipeline', slug: 'standards/bootstrap' },
      { label: 'Deployment Guide', slug: 'guides/deployment' },
    ],
  },
  {
    label: 'HTTP & API Contracts',
    items: [
      { label: 'HTTP Contract & Envelopes', slug: 'standards/http-contract' },
      { label: 'Naming Conventions', slug: 'standards/naming' },
      { label: 'OpenAPI & Scalar', slug: 'standards/openapi' },
    ],
  },
  {
    label: 'Inbound Channels & Security',
    items: [
      { label: 'Auth & Inbound Channels', slug: 'standards/auth-and-inbound' },
      { label: 'Auth Guide (Frontend)', slug: 'guides/auth-guide' },
      // files:start
      { label: 'Files Guide (Frontend)', slug: 'guides/files-guide' },
      // files:end
      // partner:start
      { label: 'Partner Integration Guide', slug: 'guides/partner-integration-guide' },
      // partner:end
    ],
  },
  {
    label: 'Data Layer',
    items: [
      { label: 'Database & Repositories', slug: 'standards/database' },
      { label: 'Transactions', slug: 'standards/transactions' },
      { label: 'Raw Queries', slug: 'standards/raw-queries' },
      { label: 'Date & Time', slug: 'standards/datetime' },
      // files:start
      { label: 'Files', slug: 'standards/files' },
      // files:end
    ],
  },
  {
    label: 'Infrastructure & Outbound',
    items: [
      { label: 'Cache', slug: 'standards/cache' },
      { label: 'Outbound Integrations', slug: 'standards/integrations' },
      { label: 'Logging', slug: 'standards/logging' },
    ],
  },
  {
    // Generated from docs/api/ (bun run openapi:update): one page per module (per router when a module has several), listed automatically.
    // Folded until one of its pages is open (Starlight expands the group of the current page).
    label: 'API Reference',
    collapsed: true,
    items: [{ autogenerate: { directory: 'api' } }],
  },
  {
    label: 'Quality Gates & Workflow',
    items: [
      { label: 'New Modules (Scaffold)', slug: 'standards/new-module' },
      { label: 'Quality Gates & Commands', slug: 'standards/quality-gates' },
      { label: 'Code Review', slug: 'standards/code-review' },
      { label: 'Testing', slug: 'standards/testing' },
      { label: 'Acceptance Run', slug: 'standards/manual-acceptance' },
      { label: 'Git Workflow & Commits', slug: 'standards/git-workflow' },
      { label: 'Documentation', slug: 'standards/documentation' },
    ],
  },
];
