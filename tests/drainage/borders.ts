// Measuring the ground where two pieces of it join: what a ridge is, what a seam is, and how both
// are put there on purpose, so that a test can show that it would notice one.
//
// Both measures look at many short lines across a border. A single line says little, because the
// ground is rough everywhere; what a join does, it does all along the border.
import {
  cellAt,
  sampleIndex,
  sampleSurfaceBatch,
  unitVector,
  type LatticeSamples,
  type Refinements,
  type SurfaceContext,
  type Vec3,
} from '@planet/core';
import {place} from '../fixtures/slice/places.ts';
import {RADIUS} from '../partition/helpers.ts';

/** A place on a border, and the direction that leads straight across it. */
export type Crossing = {readonly at: Vec3; readonly across: Vec3};

/** The heights of the ground at some directions. */
export type Heights = (points: readonly Vec3[]) => ArrayLike<number>;

export const groundOf =
  (context: SurfaceContext): Heights =>
  points => sampleSurfaceBatch(points, ['height'], context).height!;

/** The direction some metres past a border, or before it. */
export function beyond({at, across}: Crossing, meters: number): Vec3 {
  const s = meters / RADIUS;
  return unitVector({x: at.x + across.x * s, y: at.y + across.y * s, z: at.z + across.z * s});
}

/** The unit vector at a direction that points along a wish, as far as the ground allows. */
function level(at: Vec3, wish: Vec3): Vec3 {
  const up = at.x * wish.x + at.y * wish.y + at.z * wish.z;
  return unitVector({x: wish.x - up * at.x, y: wish.y - up * at.y, z: wish.z - up * at.z});
}

/** A crossing at a latitude and longitude, northward or eastward. */
export function crossingAt(latitude: number, longitude: number, towards: 'north' | 'east'): Crossing {
  const at = place(latitude, longitude);
  return {at, across: level(at, towards === 'north' ? {x: 0, y: 0, z: 1} : {x: -at.y, y: at.x, z: 0})};
}

/**
 * Crossings of the line where a property that holds in the north ends, one on each meridian. The
 * property is asked for many places at once, and must change once between the two latitudes.
 */
export function crossingsSouthward(
  meridians: readonly number[],
  north: number,
  south: number,
  holds: (points: readonly Vec3[]) => readonly boolean[],
): Crossing[] {
  const yes = meridians.map(() => north);
  const no = meridians.map(() => south);
  for (let i = 0; i < 40; i++) {
    const middle = yes.map((latitude, k) => (latitude + no[k]!) / 2);
    holds(middle.map((latitude, k) => place(latitude, meridians[k]!))).forEach((held, k) => {
      (held ? yes : no)[k] = middle[k]!;
    });
  }
  return meridians.map((longitude, k) => crossingAt((yes[k]! + no[k]!) / 2, longitude, 'north'));
}

/** Values spread evenly over a range, each in the middle of its share. */
export function spread(from: number, to: number, count: number): number[] {
  return Array.from({length: count}, (_, i) => from + ((to - from) * (i + 0.5)) / count);
}

// Ridges.

/**
 * How far a line stands above the ground some way to each side of it, in metres, on average over
 * its crossings; one number per distance, and less than nothing for a ditch.
 *
 * Borders follow water divides, which stand above the ground beside them by themselves. So a test
 * of a join gives this what the joined jobs add to the ground, not the ground.
 */
export function ridge(crossings: readonly Crossing[], distances: readonly number[], heights: Heights): number[] {
  const each = 1 + 2 * distances.length;
  const h = heights(crossings.flatMap(crossing => [0, ...distances.flatMap(d => [-d, d])].map(d => beyond(crossing, d))));
  return distances.map((_, k) => {
    let sum = 0;
    for (let i = 0; i < h.length; i += each) sum += h[i]! - (h[i + 1 + 2 * k]! + h[i + 2 + 2 * k]!) / 2;
    return sum / crossings.length;
  });
}

type Changed = {readonly samples: LatticeSamples; readonly erosion: Float64Array};

/** The same refinements with other erosion in the finest field, which the authoritative ground uses. */
function withErosion(
  source: Refinements,
  tier: 'domain' | 'subBasin',
  change: (field: Changed, own: Uint8Array) => Float64Array,
): Refinements {
  const changed = new Map<string, unknown>();
  const once = <T extends {readonly fields: readonly Changed[]; readonly own: Uint8Array}>(name: string, refinement: T): T => {
    if (!changed.has(name)) {
      const [finest, ...coarser] = refinement.fields;
      changed.set(name, {...refinement, fields: [{...finest!, erosion: change(finest!, refinement.own)}, ...coarser]});
    }
    return changed.get(name) as T;
  };
  return tier === 'domain'
    ? {...source, domain: id => once(`${id}`, source.domain(id))}
    : {...source, subBasin: id => once(`${id.domain}.${id.subBasin}`, source.subBasin(id))};
}

/** Refinements whose jobs of one tier leave the ground as they found it. */
export function withoutErosion(source: Refinements, tier: 'domain' | 'subBasin'): Refinements {
  return withErosion(source, tier, ({erosion}) => new Float64Array(erosion.length));
}

/**
 * Refinements whose jobs of one tier leave a wall along their borders: every sample less than
 * `rings` samples from one that is not the job's own is raised. Both sides raise the same samples, so
 * the ground stays continuous, and nothing but its shape gives the wall away.
 */
export function withWall(source: Refinements, tier: 'domain' | 'subBasin', meters: number, rings: number): Refinements {
  return withErosion(source, tier, ({samples, erosion}, own) => {
    const {face, x, y, count} = samples;
    const steps = Array.from({length: 2 * rings + 1}, (_, s) => s - rings);
    return erosion.map((value, i) => {
      if (i >= count) return value;
      const near = steps.some(dx =>
        steps.some(dy => {
          const j = sampleIndex(samples, face[i]!, x[i]! + dx, y[i]! + dy);
          return j < 0 || own[j] === 0;
        }),
      );
      return near ? value + meters : value;
    });
  });
}

/** Which domain and sub-basin each domain-tier cell is in, and crossings where those change. */
export type Joins = {
  /** The crossings between each two sub-basins, by both their names. */
  readonly between: ReadonlyMap<string, readonly Crossing[]>;
  /** The sub-basins, as `domain.subBasin`, that lie at one of these borders. */
  readonly names: ReadonlySet<string>;
};

/**
 * The borders between the cells of the sub-basins around some places, where the ground changes from
 * one job's result to another's. `reach` cells to each side of every crossing lie in one of them.
 */
export function joinsAround(context: SurfaceContext, centres: readonly Vec3[], reach: number): Joins {
  const {planet, refinements} = context;
  const domains = planet.graph.domains.map(({id}) => refinements.domain(id));
  const ownerOf = (face: number, x: number, y: number): string | null => {
    for (const {domain, fields, own, subBasin} of domains) {
      const i = sampleIndex(fields[0]!.samples, face, x, y);
      if (i >= 0 && own[i] === 1) return `${domain}.${subBasin[i]!}`;
    }
    return null;
  };
  const inner = new Set(
    centres.map(centre => {
      const {face, x, y} = cellAt(centre, planet.domainSampleLevel);
      return ownerOf(face, x, y);
    }),
  );
  const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
  const cells = domains.flatMap(({fields, own}) => {
    const {samples} = fields[0]!;
    return Array.from({length: samples.count}, (_, i) => ({samples, i, face: samples.face[i]!, x: samples.x[i]!, y: samples.y[i]!})).filter(
      ({i}) => own[i] === 1,
    );
  });
  const names = new Set<string>();
  for (const {face, x, y} of cells) {
    const owner = ownerOf(face, x, y)!;
    if (inner.has(owner)) names.add(owner);
    for (const [dx, dy] of sides) {
      const other = ownerOf(face, x + dx, y + dy);
      if (other !== null && inner.has(owner)) names.add(other);
    }
  }
  const between = new Map<string, Crossing[]>();
  for (const {samples, i, face, x, y} of cells) {
    const owner = ownerOf(face, x, y)!;
    for (const [dx, dy] of sides.slice(0, 2)) {
      const line = Array.from({length: 2 * reach}, (_, k) => ownerOf(face, x + (k + 1 - reach) * dx, y + (k + 1 - reach) * dy));
      const other = line[reach]!;
      if (other === owner || line.some(name => name === null || !names.has(name))) continue;
      const j = sampleIndex(samples, face, x + dx, y + dy);
      if (j < 0) continue;
      const [a, b] = [i, j].map(k => ({x: samples.position[3 * k]!, y: samples.position[3 * k + 1]!, z: samples.position[3 * k + 2]!})) as [Vec3, Vec3];
      const at = unitVector({x: a.x + b.x, y: a.y + b.y, z: a.z + b.z});
      const key = [owner, other].sort().join(' and ');
      const list = between.get(key) ?? [];
      list.push({at, across: level(at, {x: b.x - a.x, y: b.y - a.y, z: b.z - a.z})});
      between.set(key, list);
    }
  }
  return {between, names};
}

// Seams.

/** How far beside a border the ground is measured to compare with, in metres. */
const BESIDE = [-400, -250, -100, 100, 250, 400] as const;

/**
 * How sharply the ground bends on a border, over how sharply it bends beside it: about 1 where
 * nothing shows, and more for a step or a crease.
 *
 * The bend at a place is the largest of three second differences around it, `step` metres apart, so
 * that a border known to within a step is not missed. It is taken as a root mean square over the
 * crossings: a step that goes up in one place and down in the next counts in full.
 */
export function seam(crossings: readonly Crossing[], step: number, heights: Heights): number {
  const lines = [0, ...BESIDE];
  const h = heights(crossings.flatMap(crossing => lines.flatMap(line => [-2, -1, 0, 1, 2].map(k => beyond(crossing, line + k * step)))));
  const squares = lines.map(() => 0);
  for (let i = 0; i < h.length; i += 5) {
    const bends = [1, 2, 3].map(k => Math.abs(h[i + k - 1]! - 2 * h[i + k]! + h[i + k + 1]!));
    squares[(i / 5) % lines.length]! += Math.max(...bends) ** 2;
  }
  const [border, ...beside] = squares.map(sum => Math.sqrt(sum / crossings.length)) as [number, ...number[]];
  return border / (beside.reduce((a, b) => a + b, 0) / beside.length);
}
