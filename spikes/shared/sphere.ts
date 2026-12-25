// NON-SHIPPING SPIKE CODE (sprint 05). A Fibonacci sphere and a nearest-neighbour index over
// points that move.
//
// The index is latitude bands cut into cells of about equal width, built by a counting sort. It is
// exact: a query scans every cell that a cap of the search radius can touch, so what it finds does
// not depend on the cells. Ties in distance go to the lower sample index.
import {atan2, cos, sin} from '../../src/core/math/index.ts';

const PI = Math.PI;

/** Mean spacing of `count` equal-area samples on the unit sphere, in radians. */
export function sampleSpacing(count: number): number {
  return Math.sqrt((4 * PI) / count);
}

export function fibonacciSphere(count: number, x: Float64Array, y: Float64Array, z: Float64Array): void {
  const golden = PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const height = 1 - (2 * i + 1) / count;
    const ring = Math.sqrt(1 - height * height);
    x[i] = ring * cos(i * golden);
    y[i] = ring * sin(i * golden);
    z[i] = height;
  }
}

export class SphereIndex {
  readonly radius: number;
  readonly #chord2: number;
  readonly #bands: number;
  readonly #bandWidth: number;
  readonly #bandReach: number;
  readonly #cellsInBand: Int32Array;
  readonly #firstCell: Int32Array;
  /** Half-width in longitude of a search cap centred in each band; PI means the whole band. */
  readonly #window: Float64Array;
  readonly #cellStart: Int32Array;
  readonly #cellOf: Int32Array;
  readonly #latitude: Float64Array;
  readonly #longitude: Float64Array;
  /** Samples in cell order, with their positions beside them so a scan reads memory in order. */
  readonly order: Int32Array;
  readonly #sx: Float64Array;
  readonly #sy: Float64Array;
  readonly #sz: Float64Array;
  #count = 0;
  readonly #bestId = new Int32Array(64);
  readonly #best2 = new Float64Array(64);

  /** `cell` is the cell edge and `radius` the search radius, both in radians. */
  constructor(capacity: number, cell: number, radius: number) {
    this.radius = radius;
    const halfChord = 2 * sin(radius / 2);
    this.#chord2 = halfChord * halfChord;
    this.#bands = Math.floor(PI / cell);
    this.#bandWidth = PI / this.#bands;
    this.#bandReach = Math.floor(radius / this.#bandWidth) + 1;
    this.#cellsInBand = new Int32Array(this.#bands);
    this.#firstCell = new Int32Array(this.#bands + 1);
    this.#window = new Float64Array(this.#bands);
    let cells = 0;
    for (let b = 0; b < this.#bands; b++) {
      const low = Math.abs(b * this.#bandWidth - PI / 2);
      const high = Math.abs((b + 1) * this.#bandWidth - PI / 2);
      const steepest = low > high ? low : high;
      const flattest = low > high ? high : low;
      this.#cellsInBand[b] = Math.floor((2 * PI * cos(flattest)) / cell) + 1;
      this.#firstCell[b] = cells;
      cells += this.#cellsInBand[b]!;
      const c = cos(steepest);
      const s = sin(radius);
      this.#window[b] = steepest + radius >= PI / 2 || c <= s ? PI : atan2(s, Math.sqrt(c * c - s * s));
    }
    this.#firstCell[this.#bands] = cells;
    this.#cellStart = new Int32Array(cells + 1);
    this.#cellOf = new Int32Array(capacity);
    this.#latitude = new Float64Array(capacity);
    this.#longitude = new Float64Array(capacity);
    this.order = new Int32Array(capacity);
    this.#sx = new Float64Array(capacity);
    this.#sy = new Float64Array(capacity);
    this.#sz = new Float64Array(capacity);
  }

  get count(): number {
    return this.#count;
  }

  #band(latitude: number): number {
    const b = Math.floor((latitude + PI / 2) / this.#bandWidth);
    return b < 0 ? 0 : b >= this.#bands ? this.#bands - 1 : b;
  }

  /** Indexes the first `count` points, leaving out those `alive` marks as zero. */
  build(count: number, x: Float64Array, y: Float64Array, z: Float64Array, alive: Uint8Array | null): void {
    const starts = this.#cellStart.fill(0);
    let kept = 0;
    for (let i = 0; i < count; i++) {
      if (alive !== null && alive[i] === 0) {
        this.#cellOf[i] = -1;
        continue;
      }
      const latitude = atan2(z[i]!, Math.sqrt(x[i]! * x[i]! + y[i]! * y[i]!));
      const longitude = atan2(y[i]!, x[i]!);
      const b = this.#band(latitude);
      const n = this.#cellsInBand[b]!;
      let c = Math.floor(((longitude + PI) / (2 * PI)) * n);
      if (c >= n) c = n - 1;
      const cell = this.#firstCell[b]! + c;
      this.#cellOf[i] = cell;
      this.#latitude[i] = latitude;
      this.#longitude[i] = longitude;
      starts[cell]!++;
      kept++;
    }
    let sum = 0;
    for (let c = 0; c < starts.length; c++) {
      const size = starts[c]!;
      starts[c] = sum;
      sum += size;
    }
    for (let i = 0; i < count; i++) {
      const cell = this.#cellOf[i]!;
      if (cell < 0) continue;
      const slot = starts[cell]!++;
      this.order[slot] = i;
      this.#sx[slot] = x[i]!;
      this.#sy[slot] = y[i]!;
      this.#sz[slot] = z[i]!;
    }
    for (let c = starts.length - 1; c > 0; c--) starts[c] = starts[c - 1]!;
    starts[0] = 0;
    this.#count = kept;
  }

  /** Finds up to `k` samples nearest to a point, nearest first, into `#bestId` and `#best2`. */
  #search(px: number, py: number, pz: number, latitude: number, longitude: number, k: number, self: number): number {
    const bestId = this.#bestId;
    const best2 = this.#best2;
    const sx = this.#sx;
    const sy = this.#sy;
    const sz = this.#sz;
    const order = this.order;
    const starts = this.#cellStart;
    const b = this.#band(latitude);
    const window = this.#window[b]!;
    let found = 0;
    let limit = this.#chord2;
    const lastBand = b + this.#bandReach < this.#bands ? b + this.#bandReach : this.#bands - 1;
    for (let nb = b - this.#bandReach < 0 ? 0 : b - this.#bandReach; nb <= lastBand; nb++) {
      const n = this.#cellsInBand[nb]!;
      const first = this.#firstCell[nb]!;
      let from = 0;
      let to = n - 1;
      if (window < PI) {
        from = Math.floor(((longitude - window + PI) / (2 * PI)) * n);
        to = Math.floor(((longitude + window + PI) / (2 * PI)) * n);
        if (to - from >= n) {
          from = 0;
          to = n - 1;
        }
      }
      // A window that crosses the date line becomes two runs of consecutive cells.
      for (let part = 0; part < 2; part++) {
        let lo = from;
        let hi = to;
        if (part === 0) {
          if (from < 0) lo = 0;
          if (to >= n) hi = n - 1;
        } else if (from < 0) {
          lo = from + n;
          hi = n - 1;
        } else if (to >= n) {
          lo = 0;
          hi = to - n;
        } else break;
        const end = starts[first + hi + 1]!;
        for (let slot = starts[first + lo]!; slot < end; slot++) {
          const dx = sx[slot]! - px;
          const dy = sy[slot]! - py;
          const dz = sz[slot]! - pz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > limit) continue;
          const id = order[slot]!;
          if (id === self) continue;
          let at = found < k ? found : k - 1;
          if (found === k && d2 === best2[at]! && id > bestId[at]!) continue;
          while (at > 0 && (best2[at - 1]! > d2 || (best2[at - 1] === d2 && bestId[at - 1]! > id))) {
            best2[at] = best2[at - 1]!;
            bestId[at] = bestId[at - 1]!;
            at--;
          }
          best2[at] = d2;
          bestId[at] = id;
          if (found < k) found++;
          if (found === k) limit = best2[k - 1]!;
        }
      }
    }
    return found;
  }

  /**
   * The `k` nearest neighbours of every indexed sample: `neighbours[i * k + n]`, nearest first, -1
   * where fewer lie inside the search radius. Works in cell order, so consecutive queries share
   * cache lines.
   */
  neighboursOfAll(k: number, neighbours: Int32Array): void {
    for (let slot = 0; slot < this.#count; slot++) {
      const i = this.order[slot]!;
      const found = this.#search(
        this.#sx[slot]!, this.#sy[slot]!, this.#sz[slot]!, this.#latitude[i]!, this.#longitude[i]!, k, i,
      );
      const base = i * k;
      for (let n = 0; n < k; n++) neighbours[base + n] = n < found ? this.#bestId[n]! : -1;
    }
  }

  /** The `k` samples nearest to any point; returns how many were found. */
  nearest(px: number, py: number, pz: number, k: number, ids: Int32Array, distance2: Float64Array): number {
    const found = this.#search(px, py, pz, atan2(pz, Math.sqrt(px * px + py * py)), atan2(py, px), k, -1);
    for (let n = 0; n < found; n++) {
      ids[n] = this.#bestId[n]!;
      distance2[n] = this.#best2[n]!;
    }
    return found;
  }
}
