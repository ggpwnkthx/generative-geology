// The planet the tests' services serve, and digging on it without one.
import {resolve} from 'node:path';
import {applyEdit} from '@planet/core';
import type {ApplyOperation} from '@planet/service';
import {volumeContext} from '../fixtures/slice/digging.ts';

export * from '../fixtures/slice/sites.ts';

/** The slice, as a service is configured with it. */
export const PLANET_DATA = resolve(import.meta.dir, '../fixtures/slice');

/** What the worker does for a store, in this process. */
export function applyHere(): ApplyOperation {
  const context = volumeContext();
  return (_planet, operation, edits) => Promise.resolve({ok: true, result: applyEdit(operation, {...context, edits})});
}
