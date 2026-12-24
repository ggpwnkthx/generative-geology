// Bundles the browser entry point from the core's own source.
//
// Both browser legs use this: the Playwright leg injects the script into a page, and the Safari
// leg serves it. Neither transpiles to another language, so a difference between the legs is a
// difference in the engine.
import {resolve} from 'node:path';

/** Bundles `browser-entry.ts` for a browser and returns the script text. */
export async function bundleBrowserEntry(): Promise<string> {
  const entrypoint = resolve(import.meta.dir, 'browser-entry.ts');
  const result = await Bun.build({entrypoints: [entrypoint], target: 'browser', format: 'esm'});
  if (!result.success) {
    throw new Error(`browser bundle failed:\n${result.logs.map(log => String(log)).join('\n')}`);
  }
  const output = result.outputs[0];
  if (output === undefined) throw new Error('browser bundle produced no output');
  return output.text();
}
