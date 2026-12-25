// The body of a pool worker: one message in, one result out.
import {createJobRunner} from './handlers.ts';
import type {WorkerRequest, WorkerResponse} from './protocol.ts';

// A worker has no `self` in the service's type environment (no DOM lib), so the worker global is
// reached through `globalThis` and given the two members this file uses.
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

let run = createJobRunner([]);

scope.onmessage = event => {
  const message = event.data;
  if ('planets' in message) {
    run = createJobRunner(message.planets);
    return;
  }
  const {jobId, job} = message;
  let outcome;
  try {
    outcome = run(job);
  } catch (error) {
    outcome = {ok: false as const, error: (error as Error).message};
  }
  scope.postMessage({jobId, outcome});
};
