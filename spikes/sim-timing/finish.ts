// NON-SHIPPING SPIKE CODE (sprint 05). What runs once after the last step: domains, river-level
// histories, and the snapshot with its hash.
import {CanonicalWriter, sha256Hex} from '../../src/core/encoding/index.ts';
import {DOMAIN_SAMPLES, NEIGHBOURS, type Simulation} from './simulation.ts';

export type Domains = {of: Int32Array; outlets: Int32Array; catchments: number};

/** Cuts the drainage tree into connected pieces of about `DOMAIN_SAMPLES`, leaves first. */
export function divideDomains(sim: Simulation): Domains {
  const {n, receiver, drainOrder, land, neighbours, seaLevel} = sim;
  const {elevation} = sim.crust;
  const pending = new Int32Array(n);
  const isOutlet = new Uint8Array(n);
  for (let q = land - 1; q >= 0; q--) {
    const i = drainOrder[q]!;
    const size = pending[i]! + 1;
    const r = receiver[i]!;
    if (size >= DOMAIN_SAMPLES || r < 0 || elevation[r]! <= seaLevel) isOutlet[i] = 1;
    else pending[r] = pending[r]! + size;
  }
  const of = new Int32Array(n).fill(-1);
  const outlets: number[] = [];
  for (let q = 0; q < land; q++) {
    const i = drainOrder[q]!;
    if (isOutlet[i] === 1) {
      of[i] = outlets.length;
      outlets.push(i);
    } else {
      of[i] = of[receiver[i]!]!;
    }
  }
  // Small catchments along a coast are grouped with a neighbour until a group is large enough to
  // outline; the group keeps the outlet of its largest member.
  const sizes = new Int32Array(outlets.length);
  for (let q = 0; q < land; q++) sizes[of[drainOrder[q]!]!]!++;
  const total = sizes.slice();
  const group = new Int32Array(outlets.length);
  for (let d = 0; d < group.length; d++) group[d] = d;
  const root = (d: number): number => {
    let at = d;
    while (group[at] !== at) {
      group[at] = group[group[at]!]!;
      at = group[at]!;
    }
    return at;
  };
  for (let pass = 0; pass < 4; pass++) {
    for (let q = 0; q < land; q++) {
      const i = drainOrder[q]!;
      const a = root(of[i]!);
      if (total[a]! >= DOMAIN_SAMPLES / 2) continue;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (of[j]! < 0) continue;
        const b = root(of[j]!);
        if (a === b || total[a]! + total[b]! > DOMAIN_SAMPLES * 1.5) continue;
        const [keep, drop] = sizes[a]! > sizes[b]! || (sizes[a] === sizes[b] && a < b) ? [a, b] : [b, a];
        group[drop] = keep;
        total[keep] = total[keep]! + total[drop]!;
        break;
      }
    }
  }
  const renumbered = new Int32Array(outlets.length).fill(-1);
  const kept: number[] = [];
  for (let d = 0; d < outlets.length; d++) {
    if (group[d] !== d) continue;
    renumbered[d] = kept.length;
    kept.push(outlets[d]!);
  }
  for (let q = 0; q < land; q++) {
    const i = drainOrder[q]!;
    of[i] = renumbered[root(of[i]!)]!;
  }
  // Coastal extension: one ring of sea floor, and a second where the water is under 200 m deep.
  for (let ring = 0; ring < 2; ring++) {
    const before = of.slice();
    for (let i = 0; i < n; i++) {
      if (before[i]! >= 0 || elevation[i]! > seaLevel) continue;
      if (ring === 1 && seaLevel - elevation[i]! > 200) continue;
      for (let k = 0; k < NEIGHBOURS; k++) {
        const j = neighbours[i * NEIGHBOURS + k]!;
        if (j < 0) break;
        if (before[j]! >= 0) {
          of[i] = before[j]!;
          break;
        }
      }
    }
  }
  return {of, outlets: Int32Array.from(kept), catchments: outlets.length};
}

/** Follows each outlet's crust backwards: old river level and rock uplift since, for every step. */
export function traceRiverLevels(sim: Simulation, domains: Domains): {levels: Float32Array; starts: Int32Array} {
  const {steps} = sim;
  const {outlets} = domains;
  const levels = new Float32Array(outlets.length * steps * 2);
  const starts = new Int32Array(outlets.length);
  for (let d = 0; d < outlets.length; d++) {
    let i = outlets[d]!;
    let risen = 0;
    let step = steps - 1;
    for (; step >= 0; step--) {
      const lineage = sim.lineageAt[step]!;
      if (lineage !== null) i = lineage[i]!;
      if (i < 0) break;
      const level = sim.elevationAt[step]![i]!;
      if (level <= sim.seaLevelAt[step]!) break;
      const at = (d * steps + step) * 2;
      levels[at] = level + risen;
      levels[at + 1] = risen;
      risen += sim.upliftAt[step]![i]!;
    }
    starts[d] = step + 1;
  }
  return {levels, starts};
}

/** Releases the per-step values once the histories have been traced from them. */
export function discardTemporary(sim: Simulation): void {
  sim.elevationAt.length = 0;
  sim.upliftAt.length = 0;
  sim.lineageAt.length = 0;
}

export type Snapshot = {bytes: Uint8Array; sections: Record<string, number>};

/**
 * Writes the snapshot through the core's canonical writer.
 *
 * Per-sample scalars are doubles. That is the generous choice: quantizing them, which the encoding
 * contract may do, only makes the snapshot smaller.
 */
export function encodeSnapshot(sim: Simulation, domains: Domains, rivers: {levels: Float32Array; starts: Int32Array}): Snapshot {
  const writer = new CanonicalWriter();
  const sections: Record<string, number> = {};
  let from = 0;
  const close = (name: string): void => {
    sections[name] = writer.length - from;
    from = writer.length;
  };
  const doubles = (values: Float64Array): void => {
    // The canonical rule: no NaN, and no negative zero.
    const clean = new Float64Array(values.length);
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (value !== value) throw new Error('snapshot: NaN');
      clean[i] = value === 0 ? 0 : value;
    }
    writer.bytes(new Uint8Array(clean.buffer));
  };
  const raw = (values: Int32Array | Uint32Array | Uint16Array | Uint8Array | Float32Array): void => {
    writer.bytes(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
  };
  const {crust} = sim;
  writer.u32(sim.n).u32(sim.steps).u32(sim.plates).f64(sim.seaLevel);
  for (const values of [crust.rx, crust.ry, crust.rz]) doubles(values);
  close('positions');
  for (const values of [
    crust.elevation, crust.thickness, crust.age, crust.sediment, crust.hardness, sim.precipitation, sim.discharge,
  ]) {
    doubles(values);
  }
  close('sample scalars');
  raw(crust.plate);
  raw(crust.continental);
  raw(crust.crustId);
  close('sample identity');
  raw(sim.receiver);
  raw(domains.of);
  raw(domains.outlets);
  close('drainage graph and domains');
  raw(rivers.starts);
  raw(rivers.levels);
  close('river-level histories');
  for (const rotation of sim.rotations) doubles(rotation);
  close('plate rotations');
  raw(Int32Array.from(sim.events));
  raw(sim.eventPoints());
  close('event log');
  return {bytes: writer.finish(), sections};
}

export function hashSnapshot(snapshot: Snapshot): string {
  return sha256Hex(snapshot.bytes);
}
