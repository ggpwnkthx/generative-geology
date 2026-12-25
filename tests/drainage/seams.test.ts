// No seam at the shoreline, at the seaward edge of the coastal domain, where patches cross a tier
// cut-off, or on the edge of the cube. Each measure is also shown to find a seam that is put there.
//
// On the authoritative ground a seam is a step or a crease along the border: `seam` in borders.ts
// compares how the ground bends there with how it bends beside it. Between patches of two levels a
// seam is a gap between what the two draw along their shared edge, and nothing but none will do.
import {describe, expect, test} from 'bun:test';
import {
  cellAt,
  cellNeighbor,
  cellPoint,
  coarserEdgeHeights,
  domainAt,
  requestPatch,
  sampleSurfaceLod,
  sampleSurfaceNormals,
  type EdgeDirection,
  type PatchId,
  type Vec3,
} from '@planet/core';
import {LOWLAND, UPLAND, line, place, sliceContext} from '../fixtures/slice/places.ts';
import {RADIUS, angleBetween, bits} from '../partition/helpers.ts';
import {crossingAt, crossingsSouthward, groundOf, seam, spread, type Crossing, type Heights} from './borders.ts';

const context = sliceContext();
const {planet} = context;
const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = planet.parameters;
const ground = groundOf(context);

/** Metres between the places compared: the finest quads show the first, and hills the second. */
const STEPS = [1, 8] as const;

/** How much more the ground may bend on a border than beside it. Measured: at most 1.09 times. */
const LIMIT = 1.5;

/**
 * The ground with a change on the far side of each border. `change` gives metres for how far past
 * the border a place is; every second crossing gets the opposite, which no average would show.
 */
function changed(crossings: readonly Crossing[], change: (beyondMeters: number) => number): Heights {
  return points => {
    const each = points.length / crossings.length;
    return Array.from(ground(points), (height, i) => {
      const crossing = Math.floor(i / each);
      const {at, across} = crossings[crossing]!;
      const p = points[i]!;
      const past = ((p.x - at.x) * across.x + (p.y - at.y) * across.y + (p.z - at.z) * across.z) * RADIUS;
      // Only near the border, so that the ground beside it stays what it is compared with.
      return past > 0.01 && past < 50 ? height + (crossing % 2 === 0 ? 1 : -1) * change(past) : height;
    });
  };
}

function expectNoSeam(crossings: readonly Crossing[]): void {
  for (const step of STEPS) expect(seam(crossings, step, ground)).toBeLessThan(LIMIT);
  // A step of 5 cm, and a crease where the slope changes by one in ten.
  expect(seam(crossings, 1, changed(crossings, () => 0.05))).toBeGreaterThan(LIMIT);
  expect(Math.max(...STEPS.map(step => seam(crossings, step, changed(crossings, past => 0.1 * past))))).toBeGreaterThan(LIMIT);
}

/** Meridians on both sides of the cube edge, between the river's mouth and the ends of the coast. */
const MERIDIANS = spread(44.3, 45.7, 60);
const shoreline = (): Crossing[] => crossingsSouthward(MERIDIANS, 0.1, -0.8, points => Array.from(ground(points), height => height > 0));

describe('on the ground there is no seam, and one put there would be found', () => {
  test('at the shoreline', () => {
    const shore = shoreline();
    for (const height of ground(shore.map(({at}) => at)) as Float64Array) expect(Math.abs(height)).toBeLessThan(0.001);
    expectNoSeam(shore);
  }, 60_000);

  test('at the seaward edge of the coastal domain', () => {
    // Where the domain's cells end, and where its share of the ground has faded out.
    const cells = crossingsSouthward(MERIDIANS, -0.8, -2.2, points => points.map(point => domainAt(planet, point) === LOWLAND));
    const inland = ({x, y, z}: Vec3): number => planet.divides.at(x * RADIUS, y * RADIUS, z * RADIUS).inland;
    const share = crossingsSouthward(MERIDIANS, -0.8, -2.2, points => points.map(point => inland(point) > 0));
    for (const edge of [cells, share]) {
      for (const height of ground(edge.map(({at}) => at)) as Float64Array) expect(height).toBeLessThan(-150);
      expectNoSeam(edge);
    }
    // The seam there would really be, if the domain's ground did not fade into the open seabed.
    const divides = {
      ...planet.divides,
      at: (x: number, y: number, z: number) => {
        const divide = planet.divides.at(x, y, z);
        return divide.inland > 0 ? {...divide, inland: divide.inland + planet.globalSpacing} : divide;
      },
    };
    expect(seam(share, 1, groundOf({...context, planet: {...planet, divides}}))).toBeGreaterThan(100);
  }, 60_000);

  test('at the divide between the domains', () => {
    expectNoSeam(crossingsSouthward(MERIDIANS, 2.8, 1, points => points.map(point => domainAt(planet, point) === UPLAND)));
  }, 60_000);

  test('on the cube edge, from the sea to the upland', () => {
    expectNoSeam(spread(-1.3, 1.7, 60).map(latitude => crossingAt(latitude, 45, 'east')));
  }, 60_000);

  test('on the cube edge in the slope: normals taken in 3D turn no more than beside it', () => {
    const points = line([0.853, 44.9995], [0.853, 45.0005], 200);
    const normals = sampleSurfaceNormals(points, 5, context);
    const turns = normals.slice(1).map((normal, i) => angleBetween(normal, normals[i]!));
    expect(Math.max(...turns.slice(95, 105))).toBeLessThanOrEqual(Math.max(...turns.slice(0, 90), ...turns.slice(110)));
  });
});

/** The places of the samples along an edge of a patch, in the order of `coarserEdges`. */
function edgePoints(id: PatchId, edge: EdgeDirection, quads: number): Vec3[] {
  return Array.from({length: quads + 1}, (_, i) => {
    const t = i / quads;
    return cellPoint(id, edge === 'w' ? 0 : edge === 'e' ? 1 : t, edge === 's' ? 0 : edge === 'n' ? 1 : t);
  });
}

/** What a patch draws along its four edges: the height at each sample, by its place. */
function drawnAround(id: PatchId): Map<string, number> {
  const {height, quads} = requestPatch(id, ['height'], context);
  const drawn = new Map<string, number>();
  for (let i = 0; i <= quads; i++) {
    for (const [column, row] of [[i, 0], [i, quads], [0, i], [quads, i]] as const) {
      drawn.set(bits(cellPoint(id, column / quads, row / quads)), height![row * (quads + 1) + column]!);
    }
  }
  return drawn;
}

/**
 * The widest gap, in metres, between the edge a finer patch draws and what its coarser neighbour
 * draws there: every second sample is one of the neighbour's, and between two of them the
 * neighbour's quads run straight.
 */
function gap(heights: ArrayLike<number>, places: readonly Vec3[], neighbour: ReadonlyMap<string, number>): number {
  let widest = 0;
  for (let i = 0; i < places.length; i++) {
    const [before, after] = [neighbour.get(bits(places[i - (i % 2)]!)), neighbour.get(bits(places[i + (i % 2)]!))];
    if (before === undefined || after === undefined) throw new Error('the two patches share no edge here');
    widest = Math.max(widest, Math.abs(heights[i]! - (before + after) / 2));
  }
  return widest;
}

/** The two patches of a level that touch an edge of a coarser one from inside, and the neighbour there. */
function acrossEdge(point: Vec3, level: number, edge: EdgeDirection): {fine: PatchId[]; coarse: PatchId; parent: PatchId} {
  const parent = cellAt(point, level - 1);
  const next = cellNeighbor(parent, edge);
  if (next.kind !== 'cell') throw new Error('an edge neighbour always exists');
  const side = edge === 'e' || edge === 'n' ? 1 : 0;
  const fine = [0, 1].map(k => {
    const [dx, dy] = edge === 'e' || edge === 'w' ? [side, k] : [k, side];
    return {face: parent.face, level, x: 2 * parent.x + dx!, y: 2 * parent.y + dy!};
  });
  return {fine, coarse: next.id, parent};
}

describe('across a tier cut-off', () => {
  const CUT_OFFS = [domainCutOffLevel, subBasinCutOffLevel];

  test('patches meet without a gap at the shore, the seaward edge, the divide and the cube edge', () => {
    // All on the edge of the cube, which runs through everything else there is to cross.
    const places = [1.8, 0.86, -0.45, -1.35].map(latitude => place(latitude, 44.9999999));
    const crossed = {shore: false, seaward: false, divide: false};
    for (const level of CUT_OFFS) {
      const seen = new Set<string>();
      for (const point of places) {
        const {fine, coarse, parent} = acrossEdge(point, level, 'e');
        expect([parent.face, coarse.face]).toEqual([0, 1]);
        if (seen.has(`${parent.x}.${parent.y}`)) continue;
        seen.add(`${parent.x}.${parent.y}`);
        const neighbour = drawnAround(coarse);
        for (const id of fine) {
          const heights = coarserEdgeHeights(id, 'e', context);
          const along = edgePoints(id, 'e', planet.parameters.patchQuads);
          expect(gap(heights, along, neighbour)).toBe(0);
          const domains = new Set(along.map(at => domainAt(planet, at)));
          crossed.shore ||= heights.some(height => height > 0) && heights.some(height => height < 0);
          crossed.seaward ||= domains.has(null) && domains.has(LOWLAND);
          crossed.divide ||= domains.has(UPLAND) && domains.has(LOWLAND);
        }
      }
    }
    expect(crossed).toEqual({shore: true, seaward: true, divide: true});
  }, 60_000);

  test('on every edge of a patch as it is sent, and the gap it would leave without that edge is found', () => {
    // At an ordinary change of level too.
    for (const level of [...CUT_OFFS, finestPatchLevel - 5]) {
      for (const [edge, longitude] of [['e', 44.9999999], ['w', 45.02], ['n', 45.02], ['s', 45.02]] as const) {
        const {fine: [id], coarse} = acrossEdge(place(0.86, longitude), level, edge);
        const along = edgePoints(id!, edge, planet.parameters.patchQuads);
        const neighbour = drawnAround(coarse);
        // One whole product at each level is enough: at a cut-off it covers several sub-basins.
        const sent = edge === 'e' ? requestPatch(id!, ['height'], context).coarserEdges!.e : coarserEdgeHeights(id!, edge, context);
        expect(gap(sent, along, neighbour)).toBe(0);
        if (edge !== 'e') continue;
        // Its own heights there, which have the tier that the neighbour leaves out.
        const own = sampleSurfaceLod(along, level, ['height'], context).height!;
        expect(gap(own, along, neighbour)).toBeGreaterThan(CUT_OFFS.includes(level) ? 1 : 0.01);
        expect(gap(sent.map((height, i) => (i === 7 ? height + 0.001 : height)), along, neighbour)).toBeGreaterThan(0.0009);
      }
    }
  }, 60_000);

  test('the ground changes by no more than the limits of what the coarser side leaves out', () => {
    const {limits} = planet;
    const change = (points: readonly Vec3[], level: number): number => {
      const [coarse, fine] = [level - 1, level].map(at => sampleSurfaceLod(points, at, ['height'], context).height!);
      return fine!.reduce((most, height, i) => Math.max(most, Math.abs(height - coarse![i]!)), 0);
    };
    // The ground lies between the domain stage and the river's cut, so the larger limit holds.
    const domainTier = Math.max(limits.domain, limits.river);
    const subBasinTier = limits['sub-basin'] + limits.local;
    const together = domainCutOffLevel === subBasinCutOffLevel ? domainTier + subBasinTier : null;
    const domainCut = change(line([0.84, 44.98], [0.88, 45.02], 400), domainCutOffLevel);
    expect(domainCut).toBeGreaterThan(1);
    expect(domainCut).toBeLessThanOrEqual(together ?? domainTier);
    // The hills north-west of the gorge, away from the river, whose valley also narrows by level.
    const subBasinCut = change(line([0.9, 44.9], [0.95, 44.95], 400), subBasinCutOffLevel);
    expect(subBasinCut).toBeGreaterThan(1);
    expect(subBasinCut).toBeLessThanOrEqual(together ?? subBasinTier);
  });
});
