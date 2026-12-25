// The clocks, the load on the host, and the record of the machine a measurement was made on.
import {readFileSync} from 'node:fs';
import {cpus, totalmem} from 'node:os';

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

export type Machine = Readonly<Record<string, string | number>>;

export function machine(): Machine {
  const info = read('/proc/cpuinfo');
  const lscpu = Bun.spawnSync(['lscpu'], {stderr: 'ignore'}).stdout.toString();
  const field = (text: string, name: string): string => new RegExp(`^${name}\\s*:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() ?? 'unknown';
  return {
    arch: process.arch,
    // An ARM64 /proc/cpuinfo has no model name; lscpu decodes the part number.
    cpu: /^model name/m.test(info) ? field(info, 'model name') : field(lscpu, 'Model name'),
    logicalCpus: cpus().length,
    memoryBytes: totalmem(),
    kernel: read('/proc/version').split(' ')[2] ?? 'unknown',
    bun: Bun.version,
    bunRevision: Bun.revision,
  };
}

/** Busy processor time of the whole host in milliseconds, from /proc/stat (100 ticks a second). */
export function hostBusyMs(): number {
  const fields = (read('/proc/stat').split('\n')[0] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const [user = 0, nice = 0, system = 0, , , irq = 0, softirq = 0] = fields;
  return (user + nice + system + irq + softirq) * 10;
}

/** Processor time of the calling thread alone, in milliseconds. */
export function threadCpuMs(): number {
  const {user, system} = process.threadCpuUsage();
  return (user + system) / 1_000;
}

export type Timed = {readonly wallMs: number; readonly cpuMs: number};

/** Runs something once, and says how long it took. */
export function timed<T>(run: () => T): Timed & {readonly value: T} {
  const [wall, cpu] = [performance.now(), threadCpuMs()];
  const value = run();
  return {wallMs: performance.now() - wall, cpuMs: threadCpuMs() - cpu, value};
}

export type Spread = {median: number; p95: number; min: number; max: number; count: number};

export function spread(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  // The nearest rank: a value that was measured, never one between two.
  const at = (fraction: number): number => sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] ?? NaN;
  return {median: at(0.5), p95: at(0.95), min: sorted[0] ?? NaN, max: sorted.at(-1) ?? NaN, count: sorted.length};
}

/** Reads `--name value` from the command line. */
export function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
}

/** Prints a report for the runner, on one line of its own. */
export function report(value: unknown): void {
  process.stdout.write(`\n@report ${JSON.stringify(value)}\n`);
}
