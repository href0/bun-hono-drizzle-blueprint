import { envSource } from './env-source';
import {
  assertEnvironmentLoaded,
  assertNoRenamedVariables,
  EnvValidationError,
  type EnvSource,
} from './parse-env';

export interface ConfigLoader {
  /** Runs a check of the whole environment; its error joins the report. */
  check: (assertion: (source: EnvSource) => void) => void;
  /** Builds one group; its invalid variables join the report instead of stopping the import. */
  load: <TConfig>(build: (source: EnvSource) => TConfig) => TConfig;
  /** Throws one error with everything collected; the barrel calls it after every group. */
  assertValid: () => void;
}

/**
 * Collects the errors of every group, so a broken deployment is fixed in one pass (D88). Until
 * `assertValid()` has passed, a loaded config may be a stand-in: only the barrels
 * `index.ts` (application) and `platform.ts` (`src/core`, `src/database`) hand configs out
 * (`config-through-barrel`, dependency-cruiser).
 */
export const createConfigLoader = (source: EnvSource): ConfigLoader => {
  const problems: string[] = [];

  /**
   * What the groups built from an invalid one receive (redis, auth and http read `appConfig`): the
   * same group without its invalid variables. They still report their own errors, and none that
   * only follows from the first. A group with an invalid required variable has no stand-in;
   * nothing may depend on such a group.
   */
  const standIn = <TConfig>(
    build: (source: EnvSource) => TConfig,
    invalid: readonly string[],
  ): TConfig => {
    const rest = Object.fromEntries(
      Object.entries(source).filter(([name]) => !invalid.includes(name)),
    );
    try {
      return build(rest);
    } catch {
      return undefined as TConfig;
    }
  };

  return {
    check: (assertion): void => {
      try {
        assertion(source);
      } catch (err: unknown) {
        if (!(err instanceof Error)) throw err;
        problems.push(err.message.trimEnd());
      }
    },
    load: <TConfig>(build: (source: EnvSource) => TConfig): TConfig => {
      try {
        return build(source);
      } catch (err: unknown) {
        if (!(err instanceof EnvValidationError)) throw err;
        problems.push(err.message);
        return standIn(build, err.variables);
      }
    },
    assertValid: (): void => {
      if (problems.length > 0) throw new Error(problems.join('\n'));
    },
  };
};

export const configLoader = createConfigLoader(envSource);

configLoader.check(assertEnvironmentLoaded);
configLoader.check((source) => {
  assertNoRenamedVariables(source);
});
