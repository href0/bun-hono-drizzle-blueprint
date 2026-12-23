import type { Change, ClassifiedChange, Severity } from './compare';

const LABEL_WIDTH = 'BREAKING'.length;

/** From this many operations on, one and the same change is a shared component: one line. */
export const SHARED_OPERATIONS = 10;

const asList = (value: string | undefined): string[] | undefined => {
  if (value?.startsWith('[') !== true) return undefined;
  const items = JSON.parse(value) as unknown[];
  return items.map((item) => (typeof item === 'string' ? item : JSON.stringify(item)));
};

/** `+ added - removed` for a list: the whole list twice would hide the one item that changed. */
const valueChange = (before: string | undefined, after: string | undefined): string => {
  const [old, next] = [asList(before), asList(after)];
  const items =
    old && next
      ? [
          ...next.filter((item) => !old.includes(item)).map((item) => `+ ${item}`),
          ...old.filter((item) => !next.includes(item)).map((item) => `- ${item}`),
        ]
      : [];
  return items.length > 0 ? items.join(' ') : `${before ?? '(none)'} → ${after ?? '(none)'}`;
};

const describe = (change: Change, location = change.fact.location): string => {
  const { fact } = change;
  if (change.kind === 'changed') {
    return `${location}: ${change.attribute} ${valueChange(change.before, change.after)}`;
  }
  if (location === 'operation') return `operation ${change.kind}`;
  const required = fact.side === 'request' && fact.attributes.required === 'true';
  return `${location}: ${change.kind}${required && change.kind === 'added' ? ' (required)' : ''}`;
};

const labelled = (severity: Severity, text: string): string =>
  `  ${severity.padEnd(LABEL_WIDTH)}  ${text}`;

export const countBySeverity = (
  changes: readonly ClassifiedChange[],
): Record<Severity, number> => ({
  BREAKING: changes.filter((c) => c.severity === 'BREAKING').length,
  safe: changes.filter((c) => c.severity === 'safe').length,
  docs: changes.filter((c) => c.severity === 'docs').length,
});

const groupBy = (
  changes: readonly ClassifiedChange[],
  keyOf: (change: ClassifiedChange) => string,
): Map<string, ClassifiedChange[]> => {
  const groups = new Map<string, ClassifiedChange[]>();
  for (const change of changes) {
    const key = keyOf(change);
    groups.set(key, [...(groups.get(key) ?? []), change]);
  }
  return groups;
};

const operationsOf = (changes: readonly ClassifiedChange[]): number =>
  new Set(changes.map(({ change }) => change.fact.operation)).size;

/** The line of a change without its operation and status: equal lines are one change. */
const sharedLine = ({ change, severity }: ClassifiedChange): string =>
  labelled(
    severity,
    describe(change, change.fact.location.replace(/^response \d{3} /, 'response * ')),
  );

/**
 * The changes grouped per operation (`METHOD /path`), each line labelled with its severity. A change
 * of a shared component (the error envelope, a common header) is in every operation that uses it:
 * it is one line with a count, above them. Never a BREAKING one: each operation it breaks is named.
 */
export const formatReport = (changes: readonly ClassifiedChange[]): string => {
  const shared = [
    ...groupBy(
      changes.filter(
        ({ change, severity }) => severity !== 'BREAKING' && change.fact.location !== 'operation',
      ),
      sharedLine,
    ),
  ].filter(([, group]) => operationsOf(group) >= SHARED_OPERATIONS);
  const summarised = new Set(shared.flatMap(([, group]) => group));

  const counts = countBySeverity(changes);
  const lines = [
    `${String(changes.length)} change(s): ${String(counts.BREAKING)} BREAKING, ${String(counts.safe)} safe, ${String(counts.docs)} docs`,
  ];
  if (shared.length > 0) {
    lines.push('', 'Shared by many operations');
    for (const [line, group] of shared) {
      lines.push(
        `${line} (${String(group.length)} places in ${String(operationsOf(group))} operations)`,
      );
    }
  }

  const byOperation = groupBy(
    changes.filter((change) => !summarised.has(change)),
    ({ change }) => change.fact.operation,
  );
  // By path, then method: the operations of one resource stay together.
  const byPath = (operation: string): string => operation.split(' ').reverse().join(' ');
  const sortedOperations = [...byOperation.keys()].sort((a, b) =>
    byPath(a).localeCompare(byPath(b)),
  );
  for (const operation of sortedOperations) {
    lines.push('', operation);
    for (const { change, severity } of byOperation.get(operation) ?? []) {
      lines.push(labelled(severity, describe(change)));
    }
  }
  return lines.join('\n');
};
