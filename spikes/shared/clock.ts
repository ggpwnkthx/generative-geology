// NON-SHIPPING SPIKE CODE (sprint 05). The clocks, the load and the machine record.
import {readFileSync} from 'node:fs';
import {cpus, totalmem} from 'node:os';

/** Wall time and the calling thread's own CPU time, in milliseconds. */
export type Span = {wallMs: number; cpuMs: number};

/**
 * CPU time of this thread alone. The process figure also counts the engine's collector and
 * compiler threads, so the two are reported separately.
 */
export function threadCpuMs(): number {
  const usage = process.threadCpuUsage();
  return (usage.user + usage.system) / 1000;
}

export function processCpuMs(): number {
  const usage = process.cpuUsage();
  return (usage.user + usage.system) / 1000;
}

/** Accumulates time by phase name. `mark` charges everything since the previous mark to `name`. */
export class PhaseClock {
  readonly totals = new Map<string, Span>();
  #wall = performance.now();
  #cpu = threadCpuMs();

  start(): void {
    this.#wall = performance.now();
    this.#cpu = threadCpuMs();
  }

  mark(name: string): void {
    const wall = performance.now();
    const cpu = threadCpuMs();
    const total = this.totals.get(name) ?? {wallMs: 0, cpuMs: 0};
    total.wallMs += wall - this.#wall;
    total.cpuMs += cpu - this.#cpu;
    this.totals.set(name, total);
    this.#wall = wall;
    this.#cpu = cpu;
  }

  /** Returns the totals collected so far and starts again from zero. */
  take(): Record<string, Span> {
    const taken = Object.fromEntries(this.totals);
    this.totals.clear();
    return taken;
  }
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

/** The one-minute load average, which counts every process on the host. */
export function loadAverage(): number {
  return Number(read('/proc/loadavg').split(' ')[0] ?? NaN);
}

/** Busy CPU time of the whole host in milliseconds, from /proc/stat (100 ticks a second). */
export function hostBusyMs(): number {
  const fields = (read('/proc/stat').split('\n')[0] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const [user = 0, nice = 0, system = 0, , , irq = 0, softirq = 0] = fields;
  return (user + nice + system + irq + softirq) * 10;
}

/** The highest resident set this process has had, in bytes. */
export function peakResidentBytes(): number {
  const match = /VmHWM:\s+(\d+) kB/.exec(read('/proc/self/status'));
  return match ? Number(match[1]) * 1024 : 0;
}

export function machine(): Record<string, string | number> {
  const info = read('/proc/cpuinfo');
  const lscpu = Bun.spawnSync(['lscpu'], {stderr: 'ignore'}).stdout.toString();
  const field = (text: string, name: string): string =>
    new RegExp(`^${name}\\s*:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() ?? 'unknown';
  // An ARM64 /proc/cpuinfo has no model name; lscpu decodes the part number.
  return {
    arch: process.arch,
    cpu: /^model name/m.test(info) ? field(info, 'model name') : field(lscpu, 'Model name'),
    logicalCpus: cpus().length,
    l3: field(lscpu, 'L3 cache'),
    memoryBytes: totalmem(),
    kernel: read('/proc/version').split(' ')[2] ?? 'unknown',
    bun: Bun.version,
    bunRevision: Bun.revision,
  };
}

export type Spread = {median: number; min: number; max: number; p95: number; runs: number};

export function spread(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)] ?? NaN;
  const middle = sorted.length >> 1;
  const median = sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return {median, min: sorted[0]!, max: sorted.at(-1)!, p95: at(0.95), runs: sorted.length};
}
