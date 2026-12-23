import {assertLoopback, type ServiceConfig} from '../config.ts';
import {WorkerPool} from '../workers/pool.ts';
import {handleHealth} from './health.ts';
import {handleJobSubmit} from './jobs.ts';

/** Largest request body the skeleton accepts. Product and edit limits are set in sprint 03. */
const MAX_BODY_BYTES = 64 * 1024;

export type Service = {
  /** Base URL of the running service, for example `http://127.0.0.1:8787`. */
  readonly url: string;
  readonly port: number;
  readonly pool: WorkerPool;
  /** Stops accepting connections, closes open ones and terminates the workers. */
  stop(): Promise<void>;
};

export function startService(config: ServiceConfig): Service {
  assertLoopback(config.host);
  const pool = new WorkerPool(config.workers, config.maxQueue);
  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: MAX_BODY_BYTES,
    fetch: request => route(request, pool),
    error: error => Response.json({error: error.message}, {status: 500}),
  });
  const port = server.port ?? config.port;
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  return {
    url: `http://${host}:${port}`,
    port,
    pool,
    async stop() {
      await server.stop(true);
      await pool.close();
    },
  };
}

function route(request: Request, pool: WorkerPool): Promise<Response> | Response {
  const {pathname} = new URL(request.url);
  if (pathname === '/health') {
    return request.method === 'GET' ? handleHealth(pool) : methodNotAllowed('GET');
  }
  if (pathname === '/jobs') {
    return request.method === 'POST' ? handleJobSubmit(request, pool) : methodNotAllowed('POST');
  }
  return Response.json({error: 'not found'}, {status: 404});
}

function methodNotAllowed(allowed: string): Response {
  return Response.json({error: 'method not allowed'}, {status: 405, headers: {allow: allowed}});
}
