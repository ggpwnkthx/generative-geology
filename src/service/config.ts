// Service configuration. The skeleton reads it from the environment; tests pass it explicitly.

export type ServiceConfig = {
  /** Address to listen on. Until sign-in exists (sprint 08) this must be a loopback address. */
  host: string;
  /** TCP port. 0 lets the operating system pick a free one. */
  port: number;
  /** Number of workers in the pool. */
  workers: number;
  /** Jobs that may wait for a free worker before a submission is refused. */
  maxQueue: number;
};

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;
export const DEFAULT_MAX_QUEUE = 64;
export const MAX_WORKERS = 16;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

export function isLoopback(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

/**
 * Without sign-in configured, the service listens only on the local machine and refuses any other
 * address (BUILD_PLAN.md, "Service protocol"). Sprint 08 replaces this guard with authorization,
 * not with a looser rule.
 */
export function assertLoopback(host: string): void {
  if (!isLoopback(host)) {
    throw new Error(
      `refusing to listen on ${host}: without sign-in configured the service accepts only loopback addresses`,
    );
  }
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  hardwareConcurrency: number = navigator.hardwareConcurrency,
): ServiceConfig {
  return {
    host: env['PGS_HOST'] ?? DEFAULT_HOST,
    port: readInteger(env, 'PGS_PORT', DEFAULT_PORT, 0, 65535),
    workers: readInteger(env, 'PGS_WORKERS', defaultWorkers(hardwareConcurrency), 1, MAX_WORKERS),
    maxQueue: readInteger(env, 'PGS_MAX_QUEUE', DEFAULT_MAX_QUEUE, 0, 4096),
  };
}

function defaultWorkers(hardwareConcurrency: number): number {
  // Leave one core for the HTTP loop and cap the pool: the pool is for the request path, and a
  // larger default only hides a cost problem. Sprint 12 measures the right size.
  const available = Number.isFinite(hardwareConcurrency) ? Math.floor(hardwareConcurrency) : 2;
  return Math.min(8, Math.max(1, available - 1));
}

function readInteger(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}, got "${raw}"`);
  }
  return value;
}
