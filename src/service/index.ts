// What the service exposes to tests and tools. `main.ts` is the executable entry point.
export {
  assertLoopback,
  DEFAULT_HOST,
  DEFAULT_MAX_QUEUE,
  DEFAULT_PORT,
  isLoopback,
  loadConfig,
  type ServiceConfig,
} from './config.ts';
export {startService, type Service} from './http/server.ts';
export {parseJobRequest} from './http/jobs.ts';
export {runJob} from './workers/handlers.ts';
export {QueueFullError, WorkerPool} from './workers/pool.ts';
export type {
  JobFailure,
  JobOutcome,
  JobRequest,
  JobSuccess,
  PlaceholderChecksumJob,
  PlaceholderChecksumValue,
} from './workers/protocol.ts';
