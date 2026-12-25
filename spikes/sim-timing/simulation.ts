// NON-SHIPPING SPIKE CODE (sprint 05). A global simulation with a realistic workload.
//
// The operations, the data they touch and how often they run follow research/02 and the tectonics
// paper; the geology is not believable and is not meant to be. Samples ride on their plates, so
// their neighbours change and are searched again at every step, and the drainage graph is built on
// those neighbours. Crust overlaps where plates converge and gaps open where they part until the
// next ocean-crust step, which resamples everything onto a fresh Fibonacci sphere.
//
// Constants with units: distances in radians on the unit sphere, elevations in metres, one step
// is two million years.
import {cos, exp, length3, pow, sin} from '../../src/core/math/index.ts';
import {randomUnit} from '../../src/core/random/index.ts';
import {IndexedHeap} from '../shared/heap.ts';
import {fbm3, octaveSeeds} from '../shared/noise.ts';
import {SphereIndex, fibonacciSphere, sampleSpacing} from '../shared/sphere.ts';

export const NEIGHBOURS = 8;
export const DOMAIN_SAMPLES = 32;
const RADIUS_KM = 6371;
const STEP_MYR = 2;
/** 100 mm a year, the tectonics paper's top plate speed, over one step. */
const MAX_TURN = 200 / RADIUS_KM;
/** How far inland a convergent front still raises crust (the paper's subduction distance). */
const FRONT_REACH = 1800 / RADIUS_KM;
const COLLISION_REACH = 4200 / RADIUS_KM;
const OCEAN_FRACTION = 0.65;
const INITIAL_PLATES = 40;
const MAX_PLATES = 256;
const MARINE_PASSES = 4;
const HISTOGRAM_BINS = 4096;
/** Event geometry keeps one point per plate, kind and cell of this size: a formation cell, 72 km. */
const EVENT_CELL = 72 / RADIUS_KM;
const SEED = new Uint8Array([5]);

const CONVERGENT = 1;
const DIVERGENT = 2;
const TRANSFORM = 3;

export type Mark = (phase: string) => void;

export type StepStats = {
  alive: number;
  land: number;
  boundary: number;
  plates: number;
  closedBasins: number;
  unreached: number;
};

function draw(kind: number, owner: number, index: number): number {
  return randomUnit({seed: SEED, generatorVersion: 'spike', featureKind: kind, ownerId: BigInt(owner), index});
}

/** Everything that belongs to a sample and moves to the new sphere when the crust is resampled. */
class Crust {
  /** Position in the plate's frame as it was at the last resampling. */
  readonly rx: Float64Array;
  readonly ry: Float64Array;
  readonly rz: Float64Array;
  readonly plate: Uint16Array;
  readonly continental: Uint8Array;
  readonly crustId: Uint32Array;
  readonly thickness: Float64Array;
  readonly age: Float64Array;
  readonly elevation: Float64Array;
  readonly sediment: Float64Array;
  readonly hardness: Float64Array;

  constructor(n: number) {
    this.rx = new Float64Array(n);
    this.ry = new Float64Array(n);
    this.rz = new Float64Array(n);
    this.plate = new Uint16Array(n);
    this.continental = new Uint8Array(n);
    this.crustId = new Uint32Array(n);
    this.thickness = new Float64Array(n);
    this.age = new Float64Array(n);
    this.elevation = new Float64Array(n);
    this.sediment = new Float64Array(n);
    this.hardness = new Float64Array(n);
  }
}

export class Simulation {
  readonly n: number;
  readonly steps: number;
  readonly spacing: number;
  step = 0;

  crust: Crust;
  #spare: Crust;
  /** The fixed sphere every resampling returns to, and its own neighbour table. */
  readonly lx: Float64Array;
  readonly ly: Float64Array;
  readonly lz: Float64Array;
  readonly #lattice: Int32Array;

  /** Present position, set at every step. */
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly pz: Float64Array;
  readonly alive: Uint8Array;
  readonly #index: SphereIndex;
  readonly neighbours: Int32Array;

  plates = 0;
  readonly axis = new Float64Array(MAX_PLATES * 3);
  readonly speed = new Float64Array(MAX_PLATES);
  /** Rotation of each plate since the last resampling, as a unit quaternion (w, x, y, z). */
  readonly turn = new Float64Array(MAX_PLATES * 4);
  readonly #matrix = new Float64Array(MAX_PLATES * 9);
  /** Kept in the snapshot: one quaternion per plate and step. */
  readonly rotations: Float64Array[] = [];

  readonly #front: Uint8Array;
  readonly #frontSpeed: Float64Array;
  readonly #distance: Float64Array;
  readonly #source: Int32Array;
  readonly #heap: IndexedHeap;
  readonly uplift: Float64Array;
  readonly precipitation: Float64Array;
  readonly #lift: Float64Array;
  /** Land samples, each after the one it drains to. */
  readonly drainOrder: Int32Array;
  readonly receiver: Int32Array;
  readonly discharge: Float64Array;
  readonly #filled: Float64Array;
  readonly #visited: Uint8Array;
  readonly #load: Float64Array;
  readonly #queue: Int32Array;
  readonly #histogram = new Int32Array(HISTOGRAM_BINS);
  seaLevel = 0;
  land = 0;

  /** Temporary per-step storage: elevation and rock uplift of every sample, and where it came from. */
  readonly elevationAt: (Float32Array | null)[] = [];
  readonly upliftAt: (Float32Array | null)[] = [];
  readonly lineageAt: (Int32Array | null)[] = [];
  readonly seaLevelAt: number[] = [];

  /** Event log: one record per boundary run of a step, with its geometry. */
  readonly events: number[] = [];
  #eventPoints = new Float32Array(1 << 16);
  eventPointCount = 0;
  /** Points that would have been kept had every boundary sample been logged. */
  boundarySamples = 0;
  readonly #eventSeen = new Int32Array(1 << 20);

  eroded = 0;
  deposited = 0;
  exported = 0;

  constructor(n: number, steps: number) {
    this.n = n;
    this.steps = steps;
    this.spacing = sampleSpacing(n);
    this.crust = new Crust(n);
    this.#spare = new Crust(n);
    this.lx = new Float64Array(n);
    this.ly = new Float64Array(n);
    this.lz = new Float64Array(n);
    this.px = new Float64Array(n);
    this.py = new Float64Array(n);
    this.pz = new Float64Array(n);
    this.alive = new Uint8Array(n).fill(1);
    this.#index = new SphereIndex(n, this.spacing, 2 * this.spacing);
    this.neighbours = new Int32Array(n * NEIGHBOURS);
    this.#front = new Uint8Array(n);
    this.#frontSpeed = new Float64Array(n);
    this.#distance = new Float64Array(n);
    this.#source = new Int32Array(n);
    this.#heap = new IndexedHeap(n);
    this.uplift = new Float64Array(n);
    this.precipitation = new Float64Array(n);
    this.#lift = new Float64Array(n);
    this.drainOrder = new Int32Array(n);
    this.receiver = new Int32Array(n);
    this.discharge = new Float64Array(n);
    this.#filled = new Float64Array(n);
    this.#visited = new Uint8Array(n);
    this.#load = new Float64Array(n);
    this.#queue = new Int32Array(n);

    fibonacciSphere(n, this.lx, this.ly, this.lz);
    this.px.set(this.lx);
    this.py.set(this.ly);
    this.pz.set(this.lz);
    this.#index.build(n, this.px, this.py, this.pz, null);
    this.#index.neighboursOfAll(NEIGHBOURS, this.neighbours);
    this.#lattice = this.neighbours.slice();
    this.#placePlates();
  }

  #newPlate(owner: number): number {
    const p = this.plates++;
    const z = 2 * draw(1, owner, 0) - 1;
    const longitude = 2 * Math.PI * draw(1, owner, 1);
    const ring = Math.sqrt(1 - z * z);
    this.axis[p * 3] = ring * cos(longitude);
    this.axis[p * 3 + 1] = ring * sin(longitude);
    this.axis[p * 3 + 2] = z;
    this.speed[p] = MAX_TURN * (0.2 + 0.8 * draw(1, owner, 2));
    this.turn[p * 4] = 1;
    return p;
  }

  #placePlates(): void {
    const {n, crust, lx, ly, lz} = this;
    const cx: number[] = [];
    const cy: number[] = [];
    const cz: number[] = [];
    for (let p = 0; p < INITIAL_PLATES; p++) {
      this.#newPlate(p);
      const i = Math.floor(draw(2, p, 0) * n);
      cx.push(lx[i]!);
      cy.push(ly[i]!);
      cz.push(lz[i]!);
    }
    const warp = octaveSeeds(10, 4);
    const land = octaveSeeds(11, 6);
    for (let i = 0; i < n; i++) {
      const x = lx[i]!;
      const y = ly[i]!;
      const z = lz[i]!;
      const wx = x + 0.15 * fbm3(warp, x, y, z, 3, 0.5);
      const wy = y + 0.15 * fbm3(warp, y, z, x, 3, 0.5);
      const wz = z + 0.15 * fbm3(warp, z, x, y, 3, 0.5);
      let best = 0;
      let bestDot = -2;
      for (let p = 0; p < INITIAL_PLATES; p++) {
        const dot = wx * cx[p]! + wy * cy[p]! + wz * cz[p]!;
        if (dot > bestDot) {
          bestDot = dot;
          best = p;
        }
      }
      const height = fbm3(land, x, y, z, 1.5, 0.55);
      const continental = height > 0.08;
      crust.rx[i] = x;
      crust.ry[i] = y;
      crust.rz[i] = z;
      crust.plate[i] = best;
      crust.continental[i] = continental ? 1 : 0;
      crust.crustId[i] = best;
      crust.thickness[i] = continental ? 35000 : 7000;
      crust.age[i] = continental ? 1000 : 60;
      crust.elevation[i] = continental ? 200 + 1500 * (height - 0.08) : -4500 + 800 * height;
      crust.hardness[i] = 0.75 + 0.5 * draw(3, i % 4096, 0);
    }
  }

  // -------------------------------------------------------------------------------------------
  // One ordinary step

  advance(mark: Mark): StepStats {
    this.#movePlates();
    mark('plate motion');
    this.#index.build(this.n, this.px, this.py, this.pz, this.alive);
    mark('index build');
    this.#index.neighboursOfAll(NEIGHBOURS, this.neighbours);
    mark('neighbour search');
    const boundary = this.#testBoundaries();
    mark('boundary tests');
    this.#measureFronts();
    mark('front distance');
    this.#raise();
    this.#collide();
    mark('uplift and collision');
    this.#findSeaLevel();
    this.#rain();
    mark('sea level and rain');
    const {closedBasins, unreached} = this.#orderDrainage();
    mark('drainage ordering');
    this.#erode();
    mark('erosion and deposition');
    this.#record();
    mark('per-step storage');
    this.step++;
    let alive = 0;
    for (let i = 0; i < this.n; i++) alive += this.alive[i]!;
    return {alive, land: this.land, boundary, plates: this.plates, closedBasins, unreached};
  }

  #movePlates(): void {
    const {turn, axis, speed, plates} = this;
    const m = this.#matrix;
    const kept = new Float64Array(plates * 4);
    for (let p = 0; p < plates; p++) {
      const half = speed[p]! / 2;
      const s = sin(half);
      const aw = cos(half);
      const ax = axis[p * 3]! * s;
      const ay = axis[p * 3 + 1]! * s;
      const az = axis[p * 3 + 2]! * s;
      const bw = turn[p * 4]!;
      const bx = turn[p * 4 + 1]!;
      const by = turn[p * 4 + 2]!;
      const bz = turn[p * 4 + 3]!;
      let w = aw * bw - ax * bx - ay * by - az * bz;
      let x = aw * bx + ax * bw + ay * bz - az * by;
      let y = aw * by - ax * bz + ay * bw + az * bx;
      let z = aw * bz + ax * by - ay * bx + az * bw;
      const norm = Math.sqrt(w * w + x * x + y * y + z * z);
      w /= norm;
      x /= norm;
      y /= norm;
      z /= norm;
      turn[p * 4] = w;
      turn[p * 4 + 1] = x;
      turn[p * 4 + 2] = y;
      turn[p * 4 + 3] = z;
      kept.set([w, x, y, z], p * 4);
      m[p * 9] = 1 - 2 * (y * y + z * z);
      m[p * 9 + 1] = 2 * (x * y - w * z);
      m[p * 9 + 2] = 2 * (x * z + w * y);
      m[p * 9 + 3] = 2 * (x * y + w * z);
      m[p * 9 + 4] = 1 - 2 * (x * x + z * z);
      m[p * 9 + 5] = 2 * (y * z - w * x);
      m[p * 9 + 6] = 2 * (x * z - w * y);
      m[p * 9 + 7] = 2 * (y * z + w * x);
      m[p * 9 + 8] = 1 - 2 * (x * x + y * y);
    }
    this.rotations.push(kept);
    const {rx, ry, rz, plate, age} = this.crust;
    const {px, py, pz, alive} = this;
    for (let i = 0; i < this.n; i++) {
      if (alive[i] === 0) continue;
      const o = plate[i]! * 9;
      const x = rx[i]!;
      const y = ry[i]!;
      const z = rz[i]!;
      const qx = m[o]! * x + m[o + 1]! * y + m[o + 2]! * z;
      const qy = m[o + 3]! * x + m[o + 4]! * y + m[o + 5]! * z;
      const qz = m[o + 6]! * x + m[o + 7]! * y + m[o + 8]! * z;
      const size = length3(qx, qy, qz);
      px[i] = qx / size;
      py[i] = qy / size;
      pz[i] = qz / size;
      age[i] = age[i]! + STEP_MYR;
    }
  }

  /** Classifies relative motion at every pair of neighbours on different plates, and logs events. */
  #testBoundaries(): number {
    const {n, alive, neighbours, px, py, pz, axis, speed, plates} = this;
    const {plate, continental, age} = this.crust;
    const front = this.#front.fill(0);
    const frontSpeed = this.#frontSpeed.fill(0);
    const wx = new Float64Array(plates);
    const wy = new Float64Array(plates);
    const wz = new Float64Array(plates);
    const pull = new Float64Array(plates * 3);
    for (let p = 0; p < plates; p++) {
      wx[p] = axis[p * 3]! * speed[p]!;
      wy[p] = axis[p * 3 + 1]! * speed[p]!;
      wz[p] = axis[p * 3 + 2]! * speed[p]!;
    }
    let boundary = 0;
    const runs = new Int32Array(plates * 4);
    for (let i = 0; i < n; i++) {
      if (alive[i] === 0) continue;
      const a = plate[i]!;
      const x = px[i]!;
      const y = py[i]!;
      const z = pz[i]!;
      let kind = 0;
      let strongest = 0;
      let crowding = 0;
      let deepest = 0;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        const b = plate[j]!;
        if (a === b) continue;
        crowding++;
        // The boundary normal: from i towards j, tangent to the sphere at i.
        let nx = px[j]! - x;
        let ny = py[j]! - y;
        let nz = pz[j]! - z;
        const radial = nx * x + ny * y + nz * z;
        nx -= radial * x;
        ny -= radial * y;
        nz -= radial * z;
        const size = length3(nx, ny, nz);
        if (size === 0) continue;
        nx /= size;
        ny /= size;
        nz /= size;
        const dx = wx[b]! - wx[a]!;
        const dy = wy[b]! - wy[a]!;
        const dz = wz[b]! - wz[a]!;
        const vx = dy * z - dz * y;
        const vy = dz * x - dx * z;
        const vz = dx * y - dy * x;
        const normal = vx * nx + vy * ny + vz * nz;
        const total = vx * vx + vy * vy + vz * vz;
        const across = normal * normal;
        const along = total - across;
        if (total <= strongest * strongest) continue;
        strongest = Math.sqrt(total);
        kind = across < along * 0.33 ? TRANSFORM : normal < 0 ? CONVERGENT : DIVERGENT;
        deepest = continental[j] === 1 ? 2 : age[j]! < age[i]! ? 1 : 0;
      }
      if (kind === 0) continue;
      boundary++;
      front[i] = kind;
      frontSpeed[i] = strongest / (2 * MAX_TURN);
      runs[a * 4 + kind]!++;
      this.#logPoint(x, y, z, strongest, kind, a);
      if (kind === CONVERGENT && continental[i] === 0) {
        // Slab pull bends the plate's axis towards its trenches.
        pull[a * 3] = pull[a * 3]! + y * wz[a]! - z * wy[a]!;
        pull[a * 3 + 1] = pull[a * 3 + 1]! + z * wx[a]! - x * wz[a]!;
        pull[a * 3 + 2] = pull[a * 3 + 2]! + x * wy[a]! - y * wx[a]!;
      }
      // Ocean crust well inside another plate that overrides it has been subducted.
      if (continental[i] === 0 && crowding >= 5 && deepest > 0) {
        alive[i] = 0;
        front[i] = 0;
      }
    }
    for (let p = 0; p < plates; p++) {
      for (let kind = 1; kind < 4; kind++) {
        const size = runs[p * 4 + kind]!;
        if (size > 0) this.events.push(this.step, p, kind, size);
      }
      const x = axis[p * 3]! + (0.1 * pull[p * 3]!) / n;
      const y = axis[p * 3 + 1]! + (0.1 * pull[p * 3 + 1]!) / n;
      const z = axis[p * 3 + 2]! + (0.1 * pull[p * 3 + 2]!) / n;
      const size = length3(x, y, z);
      axis[p * 3] = x / size;
      axis[p * 3 + 1] = y / size;
      axis[p * 3 + 2] = z / size;
    }
    return boundary;
  }

  #logPoint(x: number, y: number, z: number, speed: number, kind: number, plate: number): void {
    this.boundarySamples++;
    const cell =
      Math.imul(Math.floor(x / EVENT_CELL), 0x9e3779b1) ^
      Math.imul(Math.floor(y / EVENT_CELL), 0x85ebca77) ^
      Math.imul(Math.floor(z / EVENT_CELL), 0xc2b2ae3d) ^
      Math.imul(plate * 4 + kind, 0x27d4eb2f);
    const slot = Math.imul(cell ^ (cell >>> 15), 0x85ebca6b) >>> 12;
    if (this.#eventSeen[slot] === this.step + 1) return;
    this.#eventSeen[slot] = this.step + 1;
    const at = this.eventPointCount * 5;
    if (at + 5 > this.#eventPoints.length) {
      const grown = new Float32Array(this.#eventPoints.length * 2);
      grown.set(this.#eventPoints);
      this.#eventPoints = grown;
    }
    this.#eventPoints[at] = x;
    this.#eventPoints[at + 1] = y;
    this.#eventPoints[at + 2] = z;
    this.#eventPoints[at + 3] = speed;
    this.#eventPoints[at + 4] = kind;
    this.eventPointCount++;
  }

  eventPoints(): Float32Array {
    return this.#eventPoints.subarray(0, this.eventPointCount * 5);
  }

  /** Distance from every sample to the nearest convergent front of its own plate, within reach. */
  #measureFronts(): void {
    const {n, alive, neighbours, px, py, pz} = this;
    const {plate} = this.crust;
    const distance = this.#distance.fill(Infinity);
    const source = this.#source.fill(-1);
    const heap = this.#heap;
    for (let i = 0; i < n; i++) {
      if (alive[i] === 1 && this.#front[i] === CONVERGENT) {
        distance[i] = 0;
        source[i] = i;
        heap.push(i, 0);
      }
    }
    while (heap.size > 0) {
      const i = heap.pop();
      const from = distance[i]!;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (plate[j] !== plate[i]) continue;
        const dx = px[j]! - px[i]!;
        const dy = py[j]! - py[i]!;
        const dz = pz[j]! - pz[i]!;
        const next = from + Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (next > FRONT_REACH || next >= distance[j]!) continue;
        distance[j] = next;
        source[j] = source[i]!;
        heap.push(j, next);
      }
    }
  }

  /** Rock uplift from subduction, and the ageing of the sea floor. */
  #raise(): void {
    const {n, alive, uplift} = this;
    const {elevation, continental, age, thickness, sediment} = this.crust;
    for (let i = 0; i < n; i++) {
      uplift[i] = 0;
      if (alive[i] === 0) continue;
      const from = this.#source[i]!;
      let rise = 0;
      if (from >= 0) {
        const d = this.#distance[i]! / FRONT_REACH;
        const reach = d < 0.15 ? d / 0.15 : ((1 - d) / 0.85) * ((1 - d) / 0.85);
        const height = elevation[i]! > 10000 ? 1 : (elevation[i]! + 10000) / 20000;
        // 0.6 mm a year at most: 1200 m in one step.
        rise = 1200 * reach * this.#frontSpeed[from]! * height * height;
      }
      if (continental[i] === 1) {
        // Old belts sink slowly back towards the continental mean, and nothing stands above 9 km.
        const settled = (elevation[i]! - 400) * 0.05 * exp(-age[i]! / 5000);
        thickness[i] = thickness[i]! + rise * 0.8;
        if (thickness[i]! > 70000) thickness[i] = 70000;
        const next = elevation[i]! + rise - settled;
        elevation[i] = next > 9000 ? 9000 : next;
      } else {
        const depth = -2500 - 350 * Math.sqrt(age[i]!);
        const floor = depth < -6000 ? -6000 : depth;
        elevation[i] = floor + rise + 0.6 * sediment[i]!;
      }
      uplift[i] = rise;
    }
  }

  /** Continental crust pushed under another continent is handed over as a terrane, with a surge. */
  #collide(): void {
    const {n, alive, neighbours, px, py, pz, plates} = this;
    const {plate, continental, elevation, rx, ry, rz} = this.crust;
    const visited = this.#visited.fill(0);
    const queue = this.#queue;
    const least = Math.floor(n / 4000) + 4;
    const wanted = new Int32Array(plates);
    for (let start = 0; start < n; start++) {
      if (visited[start] === 1 || alive[start] === 0 || continental[start] === 0) continue;
      if (this.#front[start] !== CONVERGENT) continue;
      // The connected continental piece of this plate, and which plate it is buried in.
      const a = plate[start]!;
      wanted.fill(0);
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      while (head < tail) {
        const i = queue[head++]!;
        cx += px[i]!;
        cy += py[i]!;
        cz += pz[i]!;
        for (let k = 0; k < NEIGHBOURS; k++) {
          const j = neighbours[i * NEIGHBOURS + k]!;
          if (j < 0) break;
          if (continental[j] === 0) continue;
          if (plate[j] !== a) wanted[plate[j]!]!++;
          else if (visited[j] === 0) {
            visited[j] = 1;
            queue[tail++] = j;
          }
        }
      }
      let target = -1;
      let most = least * 3;
      for (let p = 0; p < plates; p++) {
        if (wanted[p]! > most) {
          most = wanted[p]!;
          target = p;
        }
      }
      if (target < 0 || tail < least || most * 2 < tail) continue;
      const m = this.#matrix;
      const o = target * 9;
      for (let q = 0; q < tail; q++) {
        const i = queue[q]!;
        plate[i] = target;
        const x = px[i]!;
        const y = py[i]!;
        const z = pz[i]!;
        // Its new frame is the target's, so the position goes back through the target's rotation.
        rx[i] = m[o]! * x + m[o + 3]! * y + m[o + 6]! * z;
        ry[i] = m[o + 1]! * x + m[o + 4]! * y + m[o + 7]! * z;
        rz[i] = m[o + 2]! * x + m[o + 5]! * y + m[o + 8]! * z;
      }
      const size = length3(cx, cy, cz);
      const reach = COLLISION_REACH * Math.sqrt(tail / n) * 3;
      const surge = (3000 * tail) / (tail + n / 100);
      for (let i = 0; i < n; i++) {
        if (alive[i] === 0 || plate[i] !== target) continue;
        const dx = px[i]! - cx / size;
        const dy = py[i]! - cy / size;
        const dz = pz[i]! - cz / size;
        const d2 = (dx * dx + dy * dy + dz * dz) / (reach * reach);
        if (d2 >= 1) continue;
        const rise = surge * (1 - d2) * (1 - d2);
        elevation[i] = elevation[i]! + rise;
        this.uplift[i] = this.uplift[i]! + rise;
      }
      this.events.push(this.step, a, 8, tail);
    }
  }

  /** Sea level that leaves the target fraction of samples under water, from a histogram. */
  #findSeaLevel(): void {
    const {n, alive} = this;
    const {elevation} = this.crust;
    const bins = this.#histogram.fill(0);
    let total = 0;
    for (let i = 0; i < n; i++) {
      if (alive[i] === 0) continue;
      let bin = Math.floor((elevation[i]! + 8000) * (HISTOGRAM_BINS / 20000));
      if (bin < 0) bin = 0;
      if (bin >= HISTOGRAM_BINS) bin = HISTOGRAM_BINS - 1;
      bins[bin]!++;
      total++;
    }
    let below = 0;
    let bin = 0;
    while (bin < HISTOGRAM_BINS - 1 && below + bins[bin]! < total * OCEAN_FRACTION) below += bins[bin++]!;
    this.seaLevel = bin * (20000 / HISTOGRAM_BINS) - 8000;
  }

  /** Precipitation from latitude and distance to the sea, less what mountains upwind have taken. */
  #rain(): void {
    const {n, alive, neighbours, px, py, pz, precipitation, seaLevel} = this;
    const {elevation} = this.crust;
    // Steps to the sea by breadth-first search from every coast.
    const queue = this.#queue;
    const reach = this.#distance;
    let tail = 0;
    this.land = 0;
    for (let i = 0; i < n; i++) {
      if (alive[i] === 1 && elevation[i]! <= seaLevel) {
        reach[i] = 0;
        queue[tail++] = i;
      } else {
        reach[i] = -1;
        if (alive[i] === 1) this.land++;
      }
    }
    for (let head = 0; head < tail; head++) {
      const i = queue[head]!;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (reach[j]! >= 0) continue;
        reach[j] = reach[i]! + 1;
        queue[tail++] = j;
      }
    }
    // How far the wind has already lifted the air: a fixed number of sweeps upwind.
    const lift = this.#lift;
    const upwind = this.#source;
    for (let i = 0; i < n; i++) {
      upwind[i] = -1;
      lift[i] = 0;
      if (reach[i]! <= 0) continue;
      lift[i] = elevation[i]! - seaLevel;
      // Easterlies in the tropics and near the poles, westerlies between.
      const band = Math.abs(pz[i]!);
      const east = band < 0.5 || band > 0.87 ? 1 : -1;
      const wx = -py[i]! * east;
      const wy = px[i]! * east;
      let best = 0;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        const along = (px[j]! - px[i]!) * wx + (py[j]! - py[i]!) * wy;
        if (along > best) {
          best = along;
          upwind[i] = j;
        }
      }
    }
    for (let sweep = 0; sweep < 8; sweep++) {
      for (let i = 0; i < n; i++) {
        const j = upwind[i]!;
        if (j < 0) continue;
        const carried = lift[j]! * 0.9;
        if (carried > lift[i]!) lift[i] = carried;
      }
    }
    const inland = this.spacing / (1500 / RADIUS_KM);
    for (let i = 0; i < n; i++) {
      if (reach[i]! <= 0) {
        precipitation[i] = 0;
        continue;
      }
      const z = pz[i]!;
      const belt = 0.35 + 0.65 * cos(z * 6) * cos(z * 6);
      const shadow = lift[i]! - (elevation[i]! - seaLevel);
      precipitation[i] = 2 * belt * exp(-reach[i]! * inland) * exp(-shadow / 2500) + 0.05;
    }
  }

  /** Priority flood from every coast: a drainage tree that always leaves its basins. */
  #orderDrainage(): {closedBasins: number; unreached: number} {
    const {n, alive, neighbours, receiver, drainOrder, seaLevel} = this;
    const {elevation} = this.crust;
    const visited = this.#visited.fill(0);
    const filled = this.#filled;
    const heap = this.#heap;
    let count = 0;
    let closedBasins = 0;
    let unreached = 0;
    for (let i = 0; i < n; i++) {
      receiver[i] = -1;
      if (alive[i] === 0 || elevation[i]! > seaLevel) continue;
      visited[i] = 1;
      filled[i] = elevation[i]!;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (elevation[j]! > seaLevel) {
          heap.push(i, seaLevel);
          break;
        }
      }
    }
    let next = 0;
    for (;;) {
      while (heap.size > 0) {
        const i = heap.pop();
        if (elevation[i]! > seaLevel) drainOrder[count++] = i;
        const level = filled[i]! > seaLevel ? filled[i]! : seaLevel;
        for (let k = 0; k < NEIGHBOURS; k++) {
          const j = neighbours[i * NEIGHBOURS + k]!;
          if (j < 0) break;
          if (visited[j] === 1) continue;
          visited[j] = 1;
          receiver[j] = i;
          const own = elevation[j]!;
          filled[j] = own > level ? own : level + 1e-3;
          // A basin much deeper than its rim keeps its own water: a named closed basin.
          if (level - own > 1000) {
            receiver[j] = -1;
            closedBasins++;
          }
          heap.push(j, filled[j]!);
        }
      }
      // The neighbour table is not symmetric, so a few samples can be missed; each is its own sink.
      while (next < n && (visited[next] === 1 || alive[next] === 0)) next++;
      if (next === n) break;
      visited[next] = 1;
      filled[next] = elevation[next]!;
      heap.push(next, filled[next]!);
      unreached++;
    }
    this.land = count;
    return {closedBasins, unreached};
  }

  /** Discharge, implicit stream-power erosion, transport-limited deposition and marine spreading. */
  #erode(): void {
    const {n, alive, neighbours, receiver, drainOrder, discharge, precipitation, px, py, pz, land} = this;
    const {elevation, sediment, hardness, thickness} = this.crust;
    const load = this.#load.fill(0);
    discharge.fill(0);
    for (let q = land - 1; q >= 0; q--) {
      const i = drainOrder[q]!;
      discharge[i] = discharge[i]! + precipitation[i]!;
      const r = receiver[i]!;
      if (r >= 0) discharge[r] = discharge[r]! + discharge[i]!;
    }
    // Downstream first: the implicit scheme needs the receiver's new elevation.
    for (let q = 0; q < land; q++) {
      const i = drainOrder[q]!;
      const r = receiver[i]!;
      if (r < 0) continue;
      const base = elevation[r]! > this.seaLevel ? elevation[r]! : this.seaLevel;
      const own = elevation[i]!;
      if (own <= base) continue;
      const dx = px[r]! - px[i]!;
      const dy = py[r]! - py[i]!;
      const dz = pz[r]! - pz[i]!;
      const reach = Math.sqrt(dx * dx + dy * dy + dz * dz) / this.spacing;
      const f = (0.06 * hardness[i]! * pow(discharge[i]!, 0.45)) / (reach + 0.1);
      const lowered = (own + f * base) / (1 + f);
      const cut = own - lowered;
      elevation[i] = lowered;
      load[i] = cut;
      thickness[i] = thickness[i]! - cut;
      const loose = sediment[i]! < cut ? sediment[i]! : cut;
      sediment[i] = sediment[i]! - loose;
      this.eroded += cut;
    }
    // Upstream first: what a reach cannot carry stays behind.
    for (let q = land - 1; q >= 0; q--) {
      const i = drainOrder[q]!;
      const r = receiver[i]!;
      const carried = load[i]!;
      if (carried === 0) continue;
      if (r < 0) {
        this.#settle(i, carried);
        continue;
      }
      const drop = elevation[i]! - elevation[r]!;
      const capacity = 40 * Math.sqrt(discharge[i]!) * (drop > 0 ? drop / (drop + 200) : 0) + 1;
      const over = carried > capacity ? (carried - capacity) * 0.5 : 0;
      if (over > 0) this.#settle(i, over);
      if (elevation[r]! <= this.seaLevel) this.exported += carried - over;
      load[r] = load[r]! + carried - over;
      load[i] = 0;
    }
    // Sediment delivered to the sea spreads down the margin and into the trenches.
    for (let pass = 0; pass < MARINE_PASSES; pass++) {
      for (let i = 0; i < n; i++) {
        if (load[i] === 0 || alive[i] === 0 || elevation[i]! > this.seaLevel) continue;
        let lowest = -1;
        let depth = elevation[i]!;
        for (let k = 0; k < NEIGHBOURS; k++) {
          const j = neighbours[i * NEIGHBOURS + k]!;
          if (j < 0) break;
          if (elevation[j]! < depth) {
            depth = elevation[j]!;
            lowest = j;
          }
        }
        const kept = lowest < 0 || pass === MARINE_PASSES - 1 ? load[i]! : load[i]! * 0.5;
        sediment[i] = sediment[i]! + kept;
        elevation[i] = elevation[i]! + 0.6 * kept;
        if (lowest >= 0) load[lowest] = load[lowest]! + load[i]! - kept;
        load[i] = 0;
      }
    }
    // Whatever the last pass moved past its own index is laid down where it lies.
    for (let i = 0; i < n; i++) if (load[i]! > 0) sediment[i] = sediment[i]! + load[i]!;
  }

  #settle(i: number, thicknessMetres: number): void {
    this.crust.elevation[i] = this.crust.elevation[i]! + thicknessMetres;
    this.crust.sediment[i] = this.crust.sediment[i]! + thicknessMetres;
    this.deposited += thicknessMetres;
  }

  #record(): void {
    this.elevationAt.push(new Float32Array(this.crust.elevation));
    this.upliftAt.push(new Float32Array(this.uplift));
    this.lineageAt.push(null);
    this.seaLevelAt.push(this.seaLevel);
  }

  // -------------------------------------------------------------------------------------------
  // The infrequent, expensive steps

  /**
   * Ocean-crust generation: resamples everything onto the fixed sphere and fills the gaps between
   * parting plates with new crust. Runs after a step, on that step's positions.
   */
  generateOceanCrust(mark: Mark): {gap: number} {
    const {n, lx, ly, lz, plates} = this;
    const from = this.crust;
    const to = this.#spare;
    this.#index.build(n, this.px, this.py, this.pz, this.alive);
    mark('ocean crust: index build');
    const lineage = new Int32Array(n).fill(-1);
    const ids = new Int32Array(8);
    const d2 = new Float64Array(8);
    const covered = 1.5 * this.spacing;
    // Close enough that a continent covers this point. Wider, and continents grow at every pass.
    const under = 0.45 * this.spacing;
    let gap = 0;
    for (let i = 0; i < n; i++) {
      const x = lx[i]!;
      const y = ly[i]!;
      const z = lz[i]!;
      const found = this.#index.nearest(x, y, z, 6, ids, d2);
      to.rx[i] = x;
      to.ry[i] = y;
      to.rz[i] = z;
      if (found === 0 || d2[0]! > covered * covered) {
        gap++;
        continue;
      }
      // Continental crust floats over ocean crust; otherwise the nearest sample decides.
      let top = ids[0]!;
      for (let k = 1; k < found && from.continental[top] === 0; k++) {
        if (from.continental[ids[k]!] === 1 && d2[k]! < under * under) top = ids[k]!;
      }
      const p = from.plate[top]!;
      let weights = 0;
      let elevation = 0;
      let thickness = 0;
      let age = 0;
      let sediment = 0;
      let hardness = 0;
      for (let k = 0; k < found; k++) {
        const j = ids[k]!;
        if (from.plate[j] !== p || from.continental[j] !== from.continental[top]) continue;
        const weight = 1 / (d2[k]! + 1e-12);
        weights += weight;
        elevation += weight * from.elevation[j]!;
        thickness += weight * from.thickness[j]!;
        age += weight * from.age[j]!;
        sediment += weight * from.sediment[j]!;
        hardness += weight * from.hardness[j]!;
      }
      lineage[i] = top;
      to.plate[i] = p;
      to.continental[i] = from.continental[top]!;
      to.crustId[i] = from.crustId[top]!;
      to.elevation[i] = elevation / weights;
      to.thickness[i] = thickness / weights;
      to.age[i] = age / weights;
      to.sediment[i] = sediment / weights;
      to.hardness[i] = hardness / weights;
    }
    mark('ocean crust: resample');
    this.#fillGaps(to, lineage);
    mark('ocean crust: fill gaps');
    this.crust = to;
    this.#spare = from;
    this.alive.fill(1);
    this.px.set(lx);
    this.py.set(ly);
    this.pz.set(lz);
    this.neighbours.set(this.#lattice);
    for (let p = 0; p < plates; p++) this.turn.set([1, 0, 0, 0], p * 4);
    this.lineageAt[this.lineageAt.length - 1] = lineage;
    // The drainage arrays still index the old samples; the finishing stage needs them on the new.
    this.events.push(this.step, 0, 9, gap);
    mark('ocean crust: swap');
    return {gap};
  }

  /** New crust between two plates: nearest border, then the ridge midway, then age by distance. */
  #fillGaps(to: Crust, lineage: Int32Array): void {
    const {n, lx, ly, lz} = this;
    const lattice = this.#lattice;
    const heap = this.#heap;
    const border = new Float64Array(n);
    const ridge = new Float64Array(n);
    const flood = (distance: Float64Array, inherit: boolean): void => {
      while (heap.size > 0) {
        const i = heap.pop();
        for (let k = 0; k < NEIGHBOURS; k++) {
          const j = lattice[i * NEIGHBOURS + k]!;
          if (j < 0) break;
          if (lineage[j]! >= 0) continue;
          const dx = lx[j]! - lx[i]!;
          const dy = ly[j]! - ly[i]!;
          const dz = lz[j]! - lz[i]!;
          const next = distance[i]! + Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (next >= distance[j]!) continue;
          distance[j] = next;
          if (inherit) to.plate[j] = to.plate[i]!;
          heap.push(j, next);
        }
      }
    };
    border.fill(Infinity);
    ridge.fill(Infinity);
    for (let i = 0; i < n; i++) {
      if (lineage[i]! < 0) continue;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = lattice[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (lineage[j]! < 0) {
          border[i] = 0;
          heap.push(i, 0);
          break;
        }
      }
    }
    flood(border, true);
    for (let i = 0; i < n; i++) {
      if (lineage[i]! >= 0) continue;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = lattice[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (to.plate[j] !== to.plate[i]) {
          ridge[i] = 0;
          heap.push(i, 0);
          break;
        }
      }
    }
    flood(ridge, false);
    const hills = octaveSeeds(12 + this.step, 4);
    for (let i = 0; i < n; i++) {
      if (lineage[i]! >= 0) continue;
      const near = ridge[i]! === Infinity ? border[i]! : ridge[i]!;
      const share = near / (near + border[i]! + 1e-9);
      const age = share * 40;
      to.continental[i] = 0;
      to.crustId[i] = MAX_PLATES * (this.step + 1) + to.plate[i]!;
      to.age[i] = age;
      to.thickness[i] = 7000;
      to.sediment[i] = 0;
      to.hardness[i] = 1;
      to.elevation[i] = -2500 - 350 * Math.sqrt(age) + 200 * fbm3(hills, lx[i]!, ly[i]!, lz[i]!, 40, 0.5);
    }
  }

  /** Splits the largest plate along a warped Voronoi cut; the pieces drift apart. */
  rift(mark: Mark): void {
    const {n, px, py, pz, alive} = this;
    const {plate, rx, ry, rz} = this.crust;
    if (this.plates + 3 > MAX_PLATES) return;
    const sizes = new Int32Array(this.plates);
    for (let i = 0; i < n; i++) if (alive[i] === 1) sizes[plate[i]!]!++;
    let largest = 0;
    for (let p = 1; p < this.plates; p++) if (sizes[p]! > sizes[largest]!) largest = p;
    const pieces = 2 + Math.floor(draw(4, this.step, 0) * 3);
    const targets: number[] = [largest];
    const centres: number[] = [];
    for (let c = 0; c < pieces; c++) {
      let wanted = Math.floor(draw(4, this.step, 1 + c) * sizes[largest]!);
      let i = 0;
      for (; i < n - 1; i++) if (alive[i] === 1 && plate[i] === largest && wanted-- === 0) break;
      centres.push(px[i]!, py[i]!, pz[i]!);
      if (c > 0) targets.push(this.#newPlate(1000 + this.step * 8 + c));
    }
    const warp = octaveSeeds(200 + this.step, 5);
    for (let i = 0; i < n; i++) {
      if (alive[i] === 0 || plate[i] !== largest) continue;
      const x = px[i]!;
      const y = py[i]!;
      const z = pz[i]!;
      const wx = x + 0.1 * fbm3(warp, x, y, z, 6, 0.5);
      const wy = y + 0.1 * fbm3(warp, y, z, x, 6, 0.5);
      const wz = z + 0.1 * fbm3(warp, z, x, y, 6, 0.5);
      let best = 0;
      let bestDot = -2;
      for (let c = 0; c < pieces; c++) {
        const dot = wx * centres[c * 3]! + wy * centres[c * 3 + 1]! + wz * centres[c * 3 + 2]!;
        if (dot > bestDot) {
          bestDot = dot;
          best = c;
        }
      }
      if (best === 0) continue;
      // A new plate starts unrotated, so its frame is the present one.
      plate[i] = targets[best]!;
      rx[i] = x;
      ry[i] = y;
      rz[i] = z;
    }
    this.events.push(this.step, largest, 10, pieces);
    mark('rifting');
  }

  /** Rebuilds the drainage graph after the last resampling, so the finishing stage can use it. */
  finalDrainage(): void {
    this.#findSeaLevel();
    this.#rain();
    this.#orderDrainage();
    this.#erode();
  }

  /** Bytes of the simulation's typed arrays, without the engine's own overhead. */
  workingBytes(): number {
    const own = [
      this.lx, this.ly, this.lz, this.#lattice, this.px, this.py, this.pz, this.alive, this.neighbours,
      this.#front, this.#frontSpeed, this.#distance, this.#source, this.uplift, this.precipitation, this.#lift,
      this.drainOrder, this.receiver, this.discharge, this.#filled, this.#visited, this.#load, this.#queue,
    ];
    let bytes = this.n * (16 + 48);
    for (const array of own) bytes += array.byteLength;
    for (const crust of [this.crust, this.#spare]) {
      bytes += crust.rx.byteLength * 8 + this.n * 7;
    }
    return bytes;
  }

  temporaryBytes(): number {
    let bytes = 0;
    for (const list of [this.elevationAt, this.upliftAt, this.lineageAt]) {
      for (const array of list) bytes += array === null ? 0 : array.byteLength;
    }
    return bytes;
  }
}
