// The body of a pool worker: one message in, one result out.
import {runJob} from './handlers.ts';
import type {WorkerRequest, WorkerResponse} from './protocol.ts';

// A worker has no `self` in the service's type environment (no DOM lib), so the worker global is
// reached through `globalThis` and given the two members this file uses.
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

scope.onmessage = event => {
  const {jobId, job} = event.data;
  let outcome;
  try {
    outcome = runJob(job);
  } catch (error) {
    outcome = {ok: false as const, error: (error as Error).message};
  }
  scope.postMessage({jobId, outcome});
};
