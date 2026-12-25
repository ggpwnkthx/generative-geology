// NON-SHIPPING SPIKE CODE (sprint 05). The inner loops of one refinement job, and nothing else.
//
// A job covers an irregular area in the tangent plane at a point of the sphere, sampled on a
// jittered grid. It interpolates the global model into its samples, adds band-limited detail, and
// then routes and accumulates flow. The neighbour table is built by a cell search because the real
// jobs' point sets are not settled; a regular grid would get it for free.
import {cos, exp, length3, pow, sin} from '../../src/core/math/index.ts';
import {IndexedHeap} from '../shared/heap.ts';
import {fbm3, noise3, octaveSeeds} from '../shared/noise.ts';
import {SphereIndex, fibonacciSphere, sampleSpacing} from '../shared/sphere.ts';

const RADIUS_KM = 6371;
const NEIGHBOURS = 8;
/** Global samples blended into each fine sample. */
const BLEND = 8;
export const CHANNELS = 6;

export type Kind = {name: string; samples: number; spacingKm: number; octaves: number};

/**
 * The two jobs of docs/numbers.md. Octaves run from the parent's spacing down to the job's own:
 * 32 km to 1.1 km is five doublings, 1.1 km to 140 m is three.
 */
export const KINDS: Record<'domain' | 'sub-basin', Kind> = {
  domain: {name: 'domain', samples: 27_000, spacingKm: 1.1, octaves: 5},
  'sub-basin': {name: 'sub-basin', samples: 52_000, spacingKm: 0.14, octaves: 3},
};

/** The global model as a loaded snapshot holds it: positions, channels and an index over them. */
export class GlobalModel {
  readonly spacing: number;
  readonly index: SphereIndex;
  readonly channels: Float64Array[] = [];

  constructor(samples: number) {
    this.spacing = sampleSpacing(samples);
    const x = new Float64Array(samples);
    const y = new Float64Array(samples);
    const z = new Float64Array(samples);
    fibonacciSphere(samples, x, y, z);
    this.index = new SphereIndex(samples, this.spacing, 2 * this.spacing);
    this.index.build(samples, x, y, z, null);
    for (let c = 0; c < CHANNELS; c++) {
      const seeds = octaveSeeds(50 + c, 6);
      const values = new Float64Array(samples);
      for (let i = 0; i < samples; i++) values[i] = 800 + 1200 * fbm3(seeds, x[i]!, y[i]!, z[i]!, 4, 0.6);
      this.channels.push(values);
    }
  }
}

/** The buffers of one job size, reused between jobs as a worker would. */
export class RefinementJob {
  readonly kind: Kind;
  readonly n: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly #u: Float64Array;
  readonly #v: Float64Array;
  readonly #neighbours: Int32Array;
  readonly #cellStart: Int32Array;
  readonly #cellOf: Int32Array;
  readonly #order: Int32Array;
  readonly #side: number;
  readonly fields: Float64Array[] = [];
  readonly height: Float64Array;
  readonly #filled: Float64Array;
  readonly receiver: Int32Array;
  readonly drainOrder: Int32Array;
  readonly discharge: Float64Array;
  readonly #visited: Uint8Array;
  readonly #heap: IndexedHeap;
  readonly #ids = new Int32Array(BLEND);
  readonly #d2 = new Float64Array(BLEND);

  constructor(kind: Kind) {
    const n = kind.samples;
    this.kind = kind;
    this.n = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.z = new Float64Array(n);
    this.#u = new Float64Array(n);
    this.#v = new Float64Array(n);
    this.#neighbours = new Int32Array(n * NEIGHBOURS);
    // The area fills about half of its bounding square.
    this.#side = Math.floor(Math.sqrt(n * 2)) + 1;
    this.#cellStart = new Int32Array(this.#side * this.#side + 1);
    this.#cellOf = new Int32Array(n);
    this.#order = new Int32Array(n);
    for (let c = 0; c < CHANNELS; c++) this.fields.push(new Float64Array(n));
    this.height = new Float64Array(n);
    this.#filled = new Float64Array(n);
    this.receiver = new Int32Array(n);
    this.drainOrder = new Int32Array(n);
    this.discharge = new Float64Array(n);
    this.#visited = new Uint8Array(n);
    this.#heap = new IndexedHeap(n);
  }

  /** Places the samples: a jittered grid inside a wavy outline, carried onto the sphere. */
  place(seed: number, latitude: number, longitude: number): void {
    const {n, x, y, z} = this;
    const side = this.#side;
    const step = this.kind.spacingKm / RADIUS_KM;
    // East, north and up at the centre.
    const ex = -sin(longitude);
    const ey = cos(longitude);
    const nx = -sin(latitude) * cos(longitude);
    const ny = -sin(latitude) * sin(longitude);
    const nz = cos(latitude);
    const cx = cos(latitude) * cos(longitude);
    const cy = cos(latitude) * sin(longitude);
    const cz = sin(latitude);
    // Rank the grid's cells by a wavy distance from the centre and keep the nearest `n`.
    const cells = side * side;
    const rank = new Float64Array(cells);
    const bins = new Int32Array(8192);
    for (let c = 0; c < cells; c++) {
      const u = (c % side) / side - 0.5;
      const v = Math.floor(c / side) / side - 0.5;
      const wave = 1 + 0.25 * noise3(seed, u * 6, v * 6, 0.5);
      rank[c] = (u * u + v * v) * wave;
      bins[this.#bin(rank[c]!)]!++;
    }
    let cut = 0;
    let inside = 0;
    while (cut < bins.length && inside + bins[cut]! <= n) inside += bins[cut++]!;
    let spare = n - inside;
    let count = 0;
    for (let c = 0; c < cells && count < n; c++) {
      const bin = this.#bin(rank[c]!);
      if (bin > cut || (bin === cut && spare-- <= 0)) continue;
      const col = c % side;
      const row = Math.floor(c / side);
      const h = Math.imul(seed ^ Math.imul(c, 0x9e3779b1), 0x85ebca6b);
      const u = col + 0.5 + 0.6 * (((h >>> 16) & 0xff) / 255 - 0.5);
      const v = row + 0.5 + 0.6 * (((h >>> 8) & 0xff) / 255 - 0.5);
      this.#u[count] = u;
      this.#v[count] = v;
      const e = (u - side / 2) * step;
      const f = (v - side / 2) * step;
      const px = cx + e * ex + f * nx;
      const py = cy + e * ey + f * ny;
      const pz = cz + f * nz;
      const size = length3(px, py, pz);
      x[count] = px / size;
      y[count] = py / size;
      z[count] = pz / size;
      count++;
    }
    if (count !== n) throw new Error(`placed ${count} of ${n} samples`);
  }

  #bin(rank: number): number {
    const bin = Math.floor(rank * 16384);
    return bin > 8191 ? 8191 : bin;
  }

  /** The eight nearest samples of each sample, by a cell search in the job's own plane. */
  connect(): void {
    const {n} = this;
    const side = this.#side;
    const starts = this.#cellStart.fill(0);
    for (let i = 0; i < n; i++) {
      const cell = Math.floor(this.#v[i]!) * side + Math.floor(this.#u[i]!);
      this.#cellOf[i] = cell;
      starts[cell]!++;
    }
    let sum = 0;
    for (let c = 0; c < starts.length; c++) {
      const size = starts[c]!;
      starts[c] = sum;
      sum += size;
    }
    for (let i = 0; i < n; i++) this.#order[starts[this.#cellOf[i]!]!++] = i;
    for (let c = starts.length - 1; c > 0; c--) starts[c] = starts[c - 1]!;
    starts[0] = 0;
    const best = this.#d2;
    const ids = this.#ids;
    for (let i = 0; i < n; i++) {
      const cell = this.#cellOf[i]!;
      const col = cell % side;
      const row = (cell - col) / side;
      let found = 0;
      for (let r = row < 2 ? 0 : row - 2; r <= row + 2 && r < side; r++) {
        const from = starts[r * side + (col < 2 ? 0 : col - 2)]!;
        const to = starts[r * side + (col + 2 < side ? col + 2 : side - 1) + 1]!;
        for (let slot = from; slot < to; slot++) {
          const j = this.#order[slot]!;
          if (j === i) continue;
          const du = this.#u[j]! - this.#u[i]!;
          const dv = this.#v[j]! - this.#v[i]!;
          const d2 = du * du + dv * dv;
          if (found === NEIGHBOURS && d2 >= best[NEIGHBOURS - 1]!) continue;
          let at = found < NEIGHBOURS ? found++ : NEIGHBOURS - 1;
          while (at > 0 && best[at - 1]! > d2) {
            best[at] = best[at - 1]!;
            ids[at] = ids[at - 1]!;
            at--;
          }
          best[at] = d2;
          ids[at] = j;
        }
      }
      for (let k = 0; k < NEIGHBOURS; k++) this.#neighbours[i * NEIGHBOURS + k] = k < found ? ids[k]! : -1;
    }
  }

  /** Blends every channel of the global model into every sample, with smooth distance weights. */
  interpolate(global: GlobalModel): void {
    const {n, x, y, z, fields} = this;
    const {channels, index} = global;
    const ids = this.#ids;
    const d2 = this.#d2;
    const weights = new Float64Array(BLEND);
    const falloff = -1 / (0.7 * global.spacing * global.spacing);
    for (let i = 0; i < n; i++) {
      const found = index.nearest(x[i]!, y[i]!, z[i]!, BLEND, ids, d2);
      let total = 0;
      for (let k = 0; k < found; k++) {
        weights[k] = exp(d2[k]! * falloff);
        total += weights[k]!;
      }
      for (let c = 0; c < CHANNELS; c++) {
        const values = channels[c]!;
        let sum = 0;
        for (let k = 0; k < found; k++) sum += weights[k]! * values[ids[k]!]!;
        fields[c]![i] = sum / total;
      }
    }
  }

  /** The job's own noise bands, with the position warped first so ridges are not axis-aligned. */
  addDetail(seeds: Int32Array, warp: Int32Array): void {
    const {n, x, y, z, height, kind, fields} = this;
    // The first band is half as fine as the spacing times two to the number of octaves.
    let frequency = RADIUS_KM / kind.spacingKm / 2;
    for (let o = 1; o < seeds.length; o++) frequency /= 2;
    const bend = 0.3 / frequency;
    const amplitude = 200 * kind.spacingKm;
    for (let i = 0; i < n; i++) {
      const wx = x[i]! + bend * noise3(warp[0]!, x[i]! * frequency, y[i]! * frequency, z[i]! * frequency);
      const wy = y[i]! + bend * noise3(warp[1]!, x[i]! * frequency, y[i]! * frequency, z[i]! * frequency);
      const wz = z[i]! + bend * noise3(warp[2]!, x[i]! * frequency, y[i]! * frequency, z[i]! * frequency);
      height[i] = fields[0]![i]! + amplitude * fbm3(seeds, wx, wy, wz, frequency, 0.5);
    }
  }

  /** Priority flood from the job's fixed outlet: every sample gets a receiver and a place in order. */
  route(): number {
    const {n, height, receiver, drainOrder} = this;
    const neighbours = this.#neighbours;
    const visited = this.#visited.fill(0);
    const filled = this.#filled;
    const heap = this.#heap;
    let outlet = 0;
    for (let i = 1; i < n; i++) if (height[i]! < height[outlet]!) outlet = i;
    let count = 0;
    let next = 0;
    let pieces = 0;
    let start = outlet;
    for (;;) {
      visited[start] = 1;
      receiver[start] = -1;
      filled[start] = height[start]!;
      heap.push(start, filled[start]!);
      pieces++;
      while (heap.size > 0) {
        const i = heap.pop();
        drainOrder[count++] = i;
        const level = filled[i]!;
        for (let k = 0; k < NEIGHBOURS; k++) {
          const j = neighbours[i * NEIGHBOURS + k]!;
          if (j < 0) break;
          if (visited[j] === 1) continue;
          visited[j] = 1;
          receiver[j] = i;
          filled[j] = height[j]! > level ? height[j]! : level + 1e-6;
          heap.push(j, filled[j]!);
        }
      }
      while (next < n && visited[next] === 1) next++;
      if (next === n) return pieces;
      start = next;
    }
  }

  /** Discharge from the interpolated rainfall, upstream first. */
  accumulate(): void {
    const {n, receiver, drainOrder, discharge, fields} = this;
    const rain = fields[1]!;
    for (let i = 0; i < n; i++) discharge[i] = rain[i]! > 1 ? rain[i]! : 1;
    for (let q = n - 1; q >= 0; q--) {
      const i = drainOrder[q]!;
      const r = receiver[i]!;
      if (r >= 0) discharge[r] = discharge[r]! + discharge[i]!;
    }
  }

  /**
   * One implicit stream-power pass. The sprint times routing and accumulation; a real job must
   * alternate them with this, so its cost is recorded to say how many passes fit.
   */
  erode(): void {
    const {n, receiver, drainOrder, discharge, height, x, y, z} = this;
    const step = this.kind.spacingKm / RADIUS_KM;
    for (let q = 0; q < n; q++) {
      const i = drainOrder[q]!;
      const r = receiver[i]!;
      if (r < 0 || height[i]! <= height[r]!) continue;
      const dx = x[r]! - x[i]!;
      const dy = y[r]! - y[i]!;
      const dz = z[r]! - z[i]!;
      const f = (0.0004 * pow(discharge[i]!, 0.45) * step) / Math.sqrt(dx * dx + dy * dy + dz * dz);
      height[i] = (height[i]! + f * height[r]!) / (1 + f);
    }
  }
}
