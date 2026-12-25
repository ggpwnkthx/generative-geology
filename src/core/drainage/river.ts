// Rivers: the course between hand-placed or simulated nodes, and the valley they cut.
//
// A river is a function of the global graph alone, so both domains it joins see the same river
// without refining each other, and its bed falls all the way whatever the land around it does.
// Refinement adapts to it: tributaries are routed to its bed, and detail fades out towards the
// channel, so no noise can dam it.
import {latticeHash, latticeKey} from '../random/lattice.ts';
import type {Vec3} from '../partition/geometry.ts';
import {unitVector} from '../partition/geometry.ts';
import {smoothstep} from '../terrain/noise.ts';
import {FEATURE_KINDS} from '../terrain/features.ts';
import {pointDirection} from '../snapshot/frames.ts';
import type {DrainageGraph} from './graph.ts';

/** Times each stretch between two nodes is halved, moving the middle sideways each time. */
const HALVINGS = 5;

/** The most a middle moves, as a share of the stretch's length. */
const BEND = 0.11;

/** One point of a river's course. */
export type CoursePoint = {
  readonly direction: Vec3;
  readonly bedMeters: number;
  readonly depthMeters: number;
  readonly halfWidthMeters: number;
  readonly valleyMeters: number;
  readonly dischargeM3s: number;
};

/** A straight piece of a course, between two positions at the planet's radius, in metres. */
export type RiverPiece = {
  readonly river: number;
  readonly a: Vec3;
  readonly b: Vec3;
  readonly from: CoursePoint;
  readonly to: CoursePoint;
};

export type RiverCourse = {readonly river: number; readonly points: readonly CoursePoint[]};

function mixPoints(from: CoursePoint, to: CoursePoint, direction: Vec3): CoursePoint {
  return {
    direction,
    bedMeters: (from.bedMeters + to.bedMeters) / 2,
    depthMeters: (from.depthMeters + to.depthMeters) / 2,
    halfWidthMeters: (from.halfWidthMeters + to.halfWidthMeters) / 2,
    valleyMeters: (from.valleyMeters + to.valleyMeters) / 2,
    dischargeM3s: (from.dischargeM3s + to.dischargeM3s) / 2,
  };
}

/** The course of every river: its nodes with bends between them, in downstream order. */
export function riverCourses(graph: DrainageGraph, seed: Uint8Array, generatorVersion: string): RiverCourse[] {
  const key = latticeKey({seed, generatorVersion, featureKind: FEATURE_KINDS.riverBends, octave: 0});
  return graph.rivers.map(river => {
    let points = river.nodes.map(({point, ...rest}): CoursePoint => ({...rest, direction: pointDirection(point)}));
    for (let halving = 0; halving < HALVINGS; halving++) {
      const next: CoursePoint[] = [points[0]!];
      for (let i = 1; i < points.length; i++) {
        const from = points[i - 1]!;
        const to = points[i]!;
        const a = from.direction;
        const b = to.direction;
        // a × b is sideways, with the length of the stretch in radians.
        const bend = (latticeHash(key, river.id, halving, i) / 2147483648) * BEND;
        const middle = unitVector({
          x: (a.x + b.x) / 2 + (a.y * b.z - a.z * b.y) * bend,
          y: (a.y + b.y) / 2 + (a.z * b.x - a.x * b.z) * bend,
          z: (a.z + b.z) / 2 + (a.x * b.y - a.y * b.x) * bend,
        });
        next.push(mixPoints(from, to, middle), to);
      }
      points = next;
    }
    return {river: river.id, points};
  });
}

/** The pieces of all courses, with positions scaled to the planet's radius. */
export function riverPieces(courses: readonly RiverCourse[], radius: number): RiverPiece[] {
  const at = ({direction}: CoursePoint): Vec3 => ({
    x: direction.x * radius,
    y: direction.y * radius,
    z: direction.z * radius,
  });
  return courses.flatMap(({river, points}) =>
    points.slice(1).map((to, i) => ({river, a: at(points[i]!), b: at(to), from: points[i]!, to})),
  );
}

/** What a river does to the ground at a place. */
export type RiverInfluence = {
  /** How much of the land's own height is left: 0 in the channel, 1 beyond the valley. */
  readonly land: number;
  /** The river's bed beside this place. */
  readonly bedMeters: number;
  readonly depthMeters: number;
  /** Distance to the middle of the river. */
  readonly distanceMeters: number;
};

/**
 * The influence of the rivers at a position at the planet's radius, or null beyond every valley.
 *
 * Beside a bend two pieces can be equally near, and taking only the nearest would make the bed
 * jump there. Every piece in reach counts instead, by the inverse fourth power of its distance, so
 * the bed is continuous everywhere and is the river's own bed in the channel.
 *
 * `widestValley` widens narrower valleys, for patches whose quads could not carry them.
 */
export function riverInfluence(
  pieces: readonly RiverPiece[],
  x: number,
  y: number,
  z: number,
  widestValley: number,
): RiverInfluence | null {
  let weights = 0;
  let bed = 0;
  let depth = 0;
  let land = 1;
  let nearest = Infinity;
  for (const {a, b, from, to} of pieces) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const px = x - a.x;
    const py = y - a.y;
    const pz = z - a.z;
    let t = (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - dx * t;
    const ey = py - dy * t;
    const ez = pz - dz * t;
    const squared = ex * ex + ey * ey + ez * ez;
    const cut = from.valleyMeters + (to.valleyMeters - from.valleyMeters) * t;
    const valley = cut > widestValley ? cut : widestValley;
    if (squared >= valley * valley) continue;
    const distance = Math.sqrt(squared);
    const channel = from.halfWidthMeters + (to.halfWidthMeters - from.halfWidthMeters) * t;
    const left = smoothstep((distance - channel) / (valley - channel));
    if (left < land) land = left;
    if (distance < nearest) nearest = distance;
    const inside = 1 - distance / valley;
    const weight = (inside * inside) / ((squared + 1e-6) * (squared + 1e-6));
    weights += weight;
    bed += weight * (from.bedMeters + (to.bedMeters - from.bedMeters) * t);
    depth += weight * (from.depthMeters + (to.depthMeters - from.depthMeters) * t);
  }
  if (!(weights > 0)) return null;
  return {land, bedMeters: bed / weights, depthMeters: depth / weights, distanceMeters: nearest};
}

/** The pieces that can reach a position within `radius` of a centre. The order is kept. */
export function piecesNear(
  pieces: readonly RiverPiece[],
  centre: Vec3,
  radius: number,
  widestValley: number,
): RiverPiece[] {
  return pieces.filter(({a, b, from, to}) => {
    const mx = (a.x + b.x) / 2 - centre.x;
    const my = (a.y + b.y) / 2 - centre.y;
    const mz = (a.z + b.z) / 2 - centre.z;
    const lx = b.x - a.x;
    const ly = b.y - a.y;
    const lz = b.z - a.z;
    let valley = from.valleyMeters > to.valleyMeters ? from.valleyMeters : to.valleyMeters;
    if (widestValley > valley) valley = widestValley;
    const reach = radius + valley + Math.sqrt(lx * lx + ly * ly + lz * lz) / 2 + 1;
    return mx * mx + my * my + mz * mz < reach * reach;
  });
}
