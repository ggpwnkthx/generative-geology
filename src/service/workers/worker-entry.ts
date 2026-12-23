// Where the pool finds the worker.
//
// Running from source, the worker is the TypeScript file beside this one. The service bundle
// (tools/bundle/service.ts) replaces this module with the same expression carrying a `.js`
// extension, so the bundled service loads its bundled worker. Nothing else in the service needs to
// know which of the two it is running.
export const WORKER_ENTRY = new URL('./job-worker.ts', import.meta.url);
