// Crust frames: where a place of the past lies today, and the other way round.
//
// An event is recorded where its crust stood when it happened. Since then the crust's plate has
// turned, a rift may have split the crust between two plates, and the rock has risen. Everything
// here follows from the snapshot's rotations and rifts; nothing replays the plates' motion per
// query, because the rotation from each step to the present is composed once.
import {cos, sin} from '../math/trig.ts';
import {canonicalZero} from '../math/canonical.ts';
import type {Vec3} from '../partition/geometry.ts';
import type {Crust, GeoPoint, GlobalSnapshot, RiftEvent} from './format.ts';
import {SnapshotError} from './schema.ts';

/** A unit quaternion [w, x, y, z]. */
type Quaternion = readonly [number, number, number, number];

const RADIANS = Math.PI / 180;

/** The unit direction of a [latitude, longitude] in degrees. */
export function pointDirection(point: GeoPoint): Vec3 {
  const latitude = point[0] * RADIANS;
  const longitude = point[1] * RADIANS;
  const ring = cos(latitude);
  return {
    x: canonicalZero(ring * cos(longitude)),
    y: canonicalZero(ring * sin(longitude)),
    z: sin(latitude),
  };
}

function normalized(q: Quaternion): Quaternion {
  const size = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  if (!(size > 1e-6)) throw new SnapshotError('a rotation must not be zero');
  return [q[0] / size, q[1] / size, q[2] / size, q[3] / size];
}

/** The rotation that applies `b` first and then `a`. */
function compose(a: Quaternion, b: Quaternion): Quaternion {
  return normalized([
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ]);
}

function inverse(q: Quaternion): Quaternion {
  return [q[0], -q[1], -q[2], -q[3]];
}

function rotate(q: Quaternion, v: Vec3): Vec3 {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v.z - z * v.y);
  const ty = 2 * (z * v.x - x * v.z);
  const tz = 2 * (x * v.y - y * v.x);
  return {
    x: canonicalZero(v.x + w * tx + (y * tz - z * ty)),
    y: canonicalZero(v.y + w * ty + (z * tx - x * tz)),
    z: canonicalZero(v.z + w * tz + (x * ty - y * tx)),
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** A place in some frame, and how far the rock there has risen between that frame's step and today. */
export type Carried = {readonly direction: Vec3; readonly upliftMeters: number};

/** Where a place of the past lies today, and on which piece of crust. */
export type Present = Carried & {readonly crust: number};

export type Frames = {
  /**
   * Carries a place forward to the present. When rifts have split the crust since, it goes to the
   * side that holds it; a point exactly on a rift goes to the left.
   *
   * @throws {RangeError} when the crust did not exist at that step.
   */
  readonly toPresent: (crust: number, step: number, direction: Vec3) => Present;
  /** The piece of crust a present-day direction lies on. */
  readonly crustAt: (direction: Vec3) => number;
  /**
   * Carries a present-day direction back into the frame of a crust at a step, or gives null when
   * the rock there today was not part of that crust.
   */
  readonly toCrustFrame: (direction: Vec3, crust: number, step: number) => Present | null;
  /**
   * Every piece a crust has broken into by today, each with the motion that carries a place of the
   * crust at a step to where it would lie if that piece held it. Use it to bound what formed on the
   * crust; `toCrustFrame` says which piece really holds a place.
   */
  readonly placements: (crust: number, step: number) => readonly Placement[];
  /** How far the rock of a present-day piece of crust has risen since a step it or a parent lived in. */
  readonly upliftSince: (crust: number, step: number) => number;
};

/** The motion of one present-day piece of crust since a step. */
export type Placement = {readonly crust: number; readonly carry: (direction: Vec3) => Vec3};

type CrustRecord = {
  readonly crust: Crust;
  readonly rift: RiftEvent | null;
  /** The normal of the rift's plane, on the left side, in the frame of the rift's step. */
  readonly leftward: Vec3 | null;
  /** The step this crust ends at: that of its rift, or today. */
  readonly lastStep: number;
  /** Uplift from the start of each step to the crust's last step, indexed from its first step. */
  readonly upliftToEnd: readonly number[];
};

/** Expands runs of steps into one entry per step. */
function expandRuns<R extends {readonly steps: number}>(runs: readonly R[], steps: number, what: string): R[] {
  const expanded: R[] = [];
  for (const run of runs) {
    if (expanded.length + run.steps > steps) throw new SnapshotError(`${what} runs past the last step`);
    for (let i = 0; i < run.steps; i++) expanded.push(run);
  }
  if (expanded.length !== steps) throw new SnapshotError(`${what} covers ${expanded.length} steps, expected ${steps}`);
  return expanded;
}

/**
 * Composes a snapshot's plate motion and crust lineage once.
 *
 * @throws {SnapshotError} when plates, crusts and rifts do not refer to one another consistently.
 */
export function crustFrames(snapshot: GlobalSnapshot): Frames {
  const today = snapshot.steps;

  /** Per plate, the rotation from each step to the present, indexed from the plate's first step. */
  const plates = new Map<number, {firstStep: number; toToday: Quaternion[]}>();
  for (const plate of snapshot.plates) {
    if (plates.has(plate.id)) throw new SnapshotError(`plate ${plate.id} is listed twice`);
    const runs = expandRuns(plate.motion, today - plate.firstStep, `plate ${plate.id}: its motion`);
    const toToday: Quaternion[] = [[1, 0, 0, 0]];
    for (let i = runs.length - 1; i >= 0; i--) {
      toToday.push(compose(toToday[toToday.length - 1]!, normalized(runs[i]!.rotation)));
    }
    plates.set(plate.id, {firstStep: plate.firstStep, toToday: toToday.reverse()});
  }
  const toToday = (plate: number, step: number): Quaternion => {
    const motion = plates.get(plate);
    const rotation = motion?.toToday[step - motion.firstStep];
    if (rotation === undefined) throw new SnapshotError(`plate ${plate} does not exist at step ${step}`);
    return rotation;
  };

  const records = new Map<number, CrustRecord>();
  for (const crust of snapshot.crusts) {
    if (records.has(crust.id)) throw new SnapshotError(`crust ${crust.id} is listed twice`);
    const rifts = snapshot.events.filter((event): event is RiftEvent => event.kind === 'rift' && event.crust === crust.id);
    if (rifts.length > 1) throw new SnapshotError(`crust ${crust.id} is split twice; its children must be split instead`);
    const rift = rifts[0] ?? null;
    const lastStep = rift === null ? today : rift.id.step;
    if (lastStep < crust.firstStep) throw new SnapshotError(`crust ${crust.id} ends before it starts`);
    let leftward: Vec3 | null = null;
    if (rift !== null) {
      const a = pointDirection(rift.from);
      const b = pointDirection(rift.to);
      leftward = {x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x};
      if (!(dot(leftward, leftward) > 0)) throw new SnapshotError(`the rift of crust ${crust.id} has no direction`);
    }
    const runs = expandRuns(crust.uplift, lastStep - crust.firstStep, `crust ${crust.id}: its uplift`);
    const upliftToEnd = [0];
    for (let i = runs.length - 1; i >= 0; i--) {
      upliftToEnd.push(upliftToEnd[upliftToEnd.length - 1]! + runs[i]!.metersPerStep);
    }
    records.set(crust.id, {crust, rift, leftward, lastStep, upliftToEnd: upliftToEnd.reverse()});
    toToday(crust.plate, crust.firstStep);
  }
  const recordOf = (id: number): CrustRecord => {
    const found = records.get(id);
    if (found === undefined) throw new SnapshotError(`there is no crust ${id}`);
    return found;
  };
  for (const {crust, rift} of snapshot.crusts.map(entry => recordOf(entry.id))) {
    if (rift !== null) {
      for (const child of [rift.left, rift.right, rift.fill]) {
        const record = recordOf(child).crust;
        const parent = child === rift.fill ? null : crust.id;
        if (record.parent !== parent || record.firstStep !== rift.id.step) {
          throw new SnapshotError(`crust ${child} does not start at the rift of crust ${crust.id} as its child or fill`);
        }
      }
    }
    if (crust.parent !== null) {
      const split = recordOf(crust.parent).rift;
      if (split === null || (split.left !== crust.id && split.right !== crust.id)) {
        throw new SnapshotError(`crust ${crust.id} is not a side of its parent's rift`);
      }
    }
  }
  const roots = snapshot.crusts.filter(
    crust => crust.parent === null && !snapshot.events.some(event => event.kind === 'rift' && event.fill === crust.id),
  );
  const root = roots[0];
  if (root === undefined || roots.length !== 1) throw new SnapshotError('all crust must descend from one first crust');

  const checkedStep = (record: CrustRecord, step: number): void => {
    if (!Number.isInteger(step) || step < record.crust.firstStep || step > record.lastStep) {
      throw new RangeError(`crust ${record.crust.id} does not exist at step ${step}`);
    }
  };

  /** Carries a place of a crust's plate from a step to the crust's last step. */
  const toEnd = (record: CrustRecord, step: number, direction: Vec3): Vec3 => {
    const {crust, lastStep} = record;
    const forward = rotate(toToday(crust.plate, step), direction);
    return lastStep === today ? forward : rotate(inverse(toToday(crust.plate, lastStep)), forward);
  };
  const fromEnd = (record: CrustRecord, step: number, direction: Vec3): Vec3 => {
    const {crust, lastStep} = record;
    const present = lastStep === today ? direction : rotate(toToday(crust.plate, lastStep), direction);
    return rotate(inverse(toToday(crust.plate, step)), present);
  };

  const toPresent = (id: number, step: number, direction: Vec3): Present => {
    let record = recordOf(id);
    checkedStep(record, step);
    let at = step;
    let place = direction;
    let upliftMeters = 0;
    for (;;) {
      upliftMeters += record.upliftToEnd[at - record.crust.firstStep]!;
      place = toEnd(record, at, place);
      if (record.rift === null) return {crust: record.crust.id, direction: place, upliftMeters};
      at = record.lastStep;
      record = recordOf(dot(record.leftward!, place) >= 0 ? record.rift.left : record.rift.right);
    }
  };

  /**
   * Finds the rock under a present-day direction by undoing each rift, side by side. `start` is
   * where that rock stood at the first step of the crust that was searched.
   */
  const locate = (record: CrustRecord, present: Vec3): {crust: CrustRecord; start: Vec3} => {
    const {crust, rift} = record;
    if (rift === null) return {crust: record, start: fromEnd(record, crust.firstStep, present)};
    // A side starts at the step this crust ends at, so its start is a place in this crust's frame.
    const left = locate(recordOf(rift.left), present);
    if (dot(record.leftward!, left.start) >= 0) {
      return {crust: left.crust, start: fromEnd(record, crust.firstStep, left.start)};
    }
    const right = locate(recordOf(rift.right), present);
    if (dot(record.leftward!, right.start) < 0) {
      return {crust: right.crust, start: fromEnd(record, crust.firstStep, right.start)};
    }
    const fill = locate(recordOf(rift.fill), present);
    return {crust: fill.crust, start: fromEnd(record, crust.firstStep, fill.start)};
  };

  /** Follows a leaf crust's parents back to a crust and step; null when that crust is no ancestor. */
  const carryBack = (leaf: CrustRecord, id: number, step: number, present: Vec3): Present | null => {
    let record = leaf;
    let place = present;
    let upliftMeters = 0;
    while (record.crust.id !== id) {
      place = fromEnd(record, record.crust.firstStep, place);
      upliftMeters += record.upliftToEnd[0]!;
      if (record.crust.parent === null) return null;
      record = recordOf(record.crust.parent);
    }
    checkedStep(record, step);
    return {
      crust: leaf.crust.id,
      direction: fromEnd(record, step, place),
      upliftMeters: upliftMeters + record.upliftToEnd[step - record.crust.firstStep]!,
    };
  };

  const placements = (id: number, step: number): Placement[] => {
    const record = recordOf(id);
    checkedStep(record, step);
    const {rift, lastStep} = record;
    if (rift === null) return [{crust: id, carry: direction => toEnd(record, step, direction)}];
    return [rift.left, rift.right].flatMap(side =>
      placements(side, lastStep).map(({crust, carry}) => ({
        crust,
        carry: (direction: Vec3) => carry(toEnd(record, step, direction)),
      })),
    );
  };

  const upliftSince = (id: number, step: number): number => {
    let record = recordOf(id);
    let upliftMeters = 0;
    while (step < record.crust.firstStep && record.crust.parent !== null) {
      upliftMeters += record.upliftToEnd[0]!;
      record = recordOf(record.crust.parent);
    }
    checkedStep(record, step);
    return upliftMeters + record.upliftToEnd[step - record.crust.firstStep]!;
  };

  const rootRecord = recordOf(root.id);
  return {
    toPresent,
    placements,
    upliftSince,
    crustAt: direction => locate(rootRecord, direction).crust.crust.id,
    toCrustFrame: (direction, crust, step) => {
      checkedStep(recordOf(crust), step);
      return carryBack(locate(rootRecord, direction).crust, crust, step, direction);
    },
  };
}
