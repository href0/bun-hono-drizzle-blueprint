import { logger, safeErrorMessage } from '../logger';

type FetchHandler<Args extends unknown[]> = (...args: Args) => Response | Promise<Response>;

export interface GracefulShutdownOptions {
  /** How long running requests may take to finish after the first signal (D85). */
  timeoutMs: number;
  /** Closes the database and Redis; runs once no request is waited for any more. */
  closeResources: () => Promise<unknown>;
  exit: (code: number) => void;
}

export interface GracefulShutdown {
  /**
   * Wraps the server's `fetch`: answers sent while shutting down carry `Connection: close`. A
   * kept-alive connection still accepts requests after `server.stop()`, so a busy load balancer
   * would otherwise keep the shutdown waiting until its time limit.
   */
  wrap: <Args extends unknown[]>(handler: FetchHandler<Args>) => FetchHandler<Args>;
  /**
   * First signal: refuse new connections, wait for the running requests up to `timeoutMs`, close
   * the resources, exit. A second signal ends the waiting at once.
   */
  onSignal: (
    server: { stop: (closeActiveConnections?: boolean) => Promise<void> },
    signal: string,
  ) => Promise<void>;
}

const withConnectionClose = (response: Response): Response => {
  // A copy: the headers of some responses (redirects, proxied ones) cannot be changed.
  const closing = new Response(response.body, response);
  closing.headers.set('Connection', 'close');
  return closing;
};

export const createGracefulShutdown = (options: GracefulShutdownOptions): GracefulShutdown => {
  let shuttingDown = false;
  let endWaiting: (outcome: 'interrupted') => void = () => undefined;

  /**
   * Requests still running after this are cut when the process exits: on Bun 1.3.0
   * `server.stop(true)` after `server.stop(false)` neither cuts them nor returns before they end.
   */
  const waitForRequests = async (stopped: Promise<void>): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      stopped.then(() => 'finished' as const),
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(resolve, options.timeoutMs, 'timeout');
      }),
      new Promise<'interrupted'>((resolve) => {
        endWaiting = resolve;
      }),
    ]);
    clearTimeout(timer);

    if (outcome === 'finished') logger.info('Running requests finished');
    else logger.warn({ outcome }, 'Shutting down with requests still running; they are cut');
  };

  const wrap =
    <Args extends unknown[]>(handler: FetchHandler<Args>): FetchHandler<Args> =>
    async (...args) => {
      const response = await handler(...args);
      return shuttingDown ? withConnectionClose(response) : response;
    };

  return {
    wrap,

    onSignal: async (server, signal): Promise<void> => {
      if (shuttingDown) {
        logger.warn({ signal }, 'Second termination signal: not waiting for running requests');
        endWaiting('interrupted');
        return;
      }
      shuttingDown = true;
      logger.info({ signal, timeoutMs: options.timeoutMs }, 'Termination signal received');

      try {
        await waitForRequests(server.stop(false));
        await options.closeResources();
        logger.info('Database pool and Redis connections closed cleanly');
      } catch (error) {
        logger.error({ err: safeErrorMessage(error) }, 'Error during shutdown');
      }
      options.exit(0);
    },
  };
};
