// Runs the harness in an engine of this machine, as CI does, for the tests that compare two of them.
import {resolve} from 'node:path';

const HARNESS = resolve(import.meta.dir, 'harness.ts');

/** What the harness prints, or null when the engine is not on PATH. */
export async function runHarness<T>(engine: string, ...args: string[]): Promise<T | null> {
  const path = Bun.which(engine);
  if (path === null) return null;
  const child = Bun.spawn([path, HARNESS, ...args], {stdout: 'pipe', stderr: 'pipe'});
  const [output, errors, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (status !== 0) throw new Error(`${engine} exited with ${status}: ${errors}`);
  return JSON.parse(output) as T;
}
