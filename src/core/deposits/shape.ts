// The shape of a deposit, in the frame of its crust at the step it formed.
//
// A shape is a signed distance: negative inside, positive outside, in metres. It is evaluated where
// the rock was when the deposit formed, so a deposit a rift has split has one shape, and its halves
// match because both are cut from it.
import {cos, sin} from '../math/trig.ts';
import {unitVector, type Vec3} from '../partition/geometry.ts';
import type {DepositShape} from '../snapshot/format.ts';
import {pointDirection} from '../snapshot/frames.ts';
import {nearestOnTrace} from '../terrain/trace.ts';

/** One straight part of a shape: a stretch of a sheet, a passage, or a chamber of its own. */
export type ShapeLink = {
  readonly from: Vec3;
  readonly to: Vec3;
  /** The most the part reaches sideways from its line, wherever it lies between its ends. */
  readonly widthMeters: number;
  /** The elevations between which it lies, above the sea level of today, before any uplift. */
  readonly lowMeters: number;
  readonly highMeters: number;
};

export type FrameShape = {
  /** Directions of the ends times the planet's radius, for finding what is near. */
  readonly links: readonly ShapeLink[];
  /** The narrowest a drawing can be and still show the shape: a passage's or a sheet's width. */
  readonly spanMeters: number;
  /**
   * The signed distance from a place: its direction in the crust frame times the planet's radius,
   * and its elevation then.
   */
  readonly distance: (x: number, y: number, z: number, elevationMeters: number) => number;
};

function sheet(shape: Extract<DepositShape, {kind: 'sheet'}>, radius: number): FrameShape {
  const {thicknessMeters, topMeters, bottomMeters} = shape;
  const trace = shape.trace.map((point): Vec3 => {
    const {x, y, z} = pointDirection(point);
    return {x: x * radius, y: y * radius, z: z * radius};
  });
  // Between two points a piece follows the ground, so the way to it is measured from the plane through
  // both and the planet's centre. The straight line passes metres under a piece some kilometres long.
  const planes = trace.slice(1).map((to, i): Vec3 => {
    const from = trace[i]!;
    return unitVector({
      x: from.y * to.z - from.z * to.y,
      y: from.z * to.x - from.x * to.z,
      z: from.x * to.y - from.y * to.x,
    });
  });
  const dip = (shape.dipDegrees * Math.PI) / 180;
  const steepness = sin(dip);
  // The trace is where the sheet passes elevation 0; from there it goes down to the left.
  const lean = shape.dipDegrees === 90 ? 0 : cos(dip) / steepness;
  const deepest = Math.abs(topMeters) > Math.abs(bottomMeters) ? Math.abs(topMeters) : Math.abs(bottomMeters);
  const widthMeters = thicknessMeters / 2 / steepness + lean * deepest;
  return {
    links: trace.slice(1).map((to, i) => ({from: trace[i]!, to, widthMeters, lowMeters: bottomMeters, highMeters: topMeters})),
    spanMeters: thicknessMeters,
    distance: (x, y, z, elevation) => {
      const {piece, along, squared, side} = nearestOnTrace(trace, x, y, z);
      // Its ends are cut off square, not rounded.
      if ((piece === 0 && along === 0) || (piece === trace.length - 2 && along === 1)) return Infinity;
      const plane = planes[piece]!;
      const beside = along > 0 && along < 1;
      const away = beside ? Math.abs(x * plane.x + y * plane.y + z * plane.z) : Math.sqrt(squared);
      const left = side >= 0 ? away : -away;
      const across = Math.abs(left + elevation * lean) * steepness - thicknessMeters / 2;
      const above = elevation - topMeters;
      const below = bottomMeters - elevation;
      const vertical = above > below ? above : below;
      return across > vertical ? across : vertical;
    },
  };
}

function passages(shape: Extract<DepositShape, {kind: 'passages'}>, radius: number): FrameShape {
  const nodes = shape.nodes.map(({point, elevationMeters, radiusMeters}) => {
    const {x, y, z} = pointDirection(point);
    return {x, y, z, elevation: elevationMeters, width: radiusMeters};
  });
  // A node is a chamber of its own as well, so one that nothing links to exists too.
  const pairs = [...nodes.map((_node, i) => [i, i] as const), ...shape.links];
  const axes = pairs.map(([from, to]) => {
    const a = nodes[from]!;
    const b = nodes[to]!;
    const ra = radius + a.elevation;
    const rb = radius + b.elevation;
    const [dx, dy, dz] = [b.x * rb - a.x * ra, b.y * rb - a.y * ra, b.z * rb - a.z * ra];
    const squared = dx * dx + dy * dy + dz * dz;
    return {x: a.x * ra, y: a.y * ra, z: a.z * ra, dx, dy, dz, squared, a: a.width, b: b.width};
  });
  let spanMeters = 0;
  for (const {width} of nodes) if (2 * width > spanMeters) spanMeters = 2 * width;
  return {
    links: pairs.map(([from, to]) => {
      const a = nodes[from]!;
      const b = nodes[to]!;
      const low = a.elevation - a.width < b.elevation - b.width ? a.elevation - a.width : b.elevation - b.width;
      const high = a.elevation + a.width > b.elevation + b.width ? a.elevation + a.width : b.elevation + b.width;
      return {
        from: {x: a.x * radius, y: a.y * radius, z: a.z * radius},
        to: {x: b.x * radius, y: b.y * radius, z: b.z * radius},
        widthMeters: a.width > b.width ? a.width : b.width,
        lowMeters: low,
        highMeters: high,
      };
    }),
    spanMeters,
    distance: (x, y, z, elevation) => {
      const scale = 1 + elevation / radius;
      let nearest = Infinity;
      for (const {x: ax, y: ay, z: az, dx, dy, dz, squared, a, b} of axes) {
        const px = x * scale - ax;
        const py = y * scale - ay;
        const pz = z * scale - az;
        let t = squared > 0 ? (px * dx + py * dy + pz * dz) / squared : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - dx * t;
        const ey = py - dy * t;
        const ez = pz - dz * t;
        const distance = Math.sqrt(ex * ex + ey * ey + ez * ez) - (a + (b - a) * t);
        if (distance < nearest) nearest = distance;
      }
      return nearest;
    },
  };
}

/** Prepares a shape for evaluation. */
export function frameShape(shape: DepositShape, radius: number): FrameShape {
  return shape.kind === 'sheet' ? sheet(shape, radius) : passages(shape, radius);
}
