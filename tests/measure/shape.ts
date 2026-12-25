#!/usr/bin/env bun
// What the slice looks like, in numbers. None of these depends on the machine or on time.
//
//   bun tests/measure/shape.ts --section sizes|stages|levels|caves
//
// `levels` draws a feature at a level the way the viewer does, from the corners of the level's quads,
// and holds it against the authoritative surface.
import {
  MAX_BRICK_INDEX,
  NO_EDITS,
  PATCH_CHANNELS,
  brickAt,
  brickIdToString,
  brickMeters,
  brickOrigin,
  cellAt,
  cellNeighbors,
  cellPoint,
  deriveTierCutOffs,
  domainAt,
  length3,
  materialCode,
  omittedMeters,
  openPlanet,
  patchIdToString,
  pointDirection,
  readSnapshot,
  requestBrick,
  requestPatch,
  sampleSurfaceBatch,
  sampleSurfaceLod,
  scaleVector,
  surfaceContext,
  tangentFrame,
  unitVector,
  visibleErrorPixels,
  type PlacedDeposit,
  type Planet,
  type StageName,
  type SurfaceContext,
  type Vec3,
} from '@planet/core';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE} from '../fixtures/slice/index.ts';
import {LOWLAND, UPLAND, line, place, sliceContext} from '../fixtures/slice/places.ts';
import {option, report, spread} from './clock.ts';

const context = sliceContext();
const {planet} = context;
const {parameters, radius} = planet;
const {patchQuads, finestPatchLevel, formationCellLevel, voxelMeters} = parameters;

type Position = Vec3;
/** Metres between cell centres at a level, on average. */
const cellMeters = (level: number): number => (Math.sqrt((4 * Math.PI) / 6) * radius) / 2 ** level;
const quadMeters = (level: number): number => cellMeters(level) / patchQuads;
const quadLevels = Math.log2(patchQuads);
const LEVELS = Array.from({length: finestPatchLevel + 1}, (_, level) => level);

/** A direction some metres east and north of another. */
function offset(from: Vec3, east: number, north: number): Vec3 {
  const {a, b} = tangentFrame(from);
  return unitVector({
    x: from.x + (a.x * east + b.x * north) / radius,
    y: from.y + (a.y * east + b.y * north) / radius,
    z: from.z + (a.z * east + b.z * north) / radius,
  });
}

function metersBetween(a: Vec3, b: Vec3): number {
  return length3(a.x - b.x, a.y - b.y, a.z - b.z) * radius;
}

const heightsOf = (points: readonly Vec3[], from: SurfaceContext = context): Float64Array => sampleSurfaceBatch(points, ['height'], from).height!;

// ---------------------------------------------------------------------------------------------
// sizes: the planet, its cells, and the two jobs

function sizes(): unknown {
  const cells = (level: number, from: readonly Vec3[]): {side: ReturnType<typeof spread>; quad: ReturnType<typeof spread>} => {
    const sides: number[] = [];
    const quads: number[] = [];
    for (const direction of from) {
      const id = cellAt(direction, level);
      const at = (s: number, t: number): Vec3 => cellPoint(id, s, t);
      sides.push(metersBetween(at(0, 0), at(1, 0)), metersBetween(at(0, 0), at(0, 1)));
      const step = 1 / patchQuads;
      quads.push(metersBetween(at(0, 0), at(step, 0)), metersBetween(at(0, 0), at(0, step)));
    }
    return {side: spread(sides), quad: spread(quads)};
  };
  // Over the whole planet, evenly, and at the slice's caves, which lie on a cube edge.
  const sphere = Array.from({length: 4_000}, (_, i): Vec3 => {
    const z = 1 - (2 * i + 1) / 4_000;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    const across = Math.sqrt(1 - z * z);
    return {x: across * Math.cos(turn), y: across * Math.sin(turn), z};
  });
  // What float32 vertices lose, measured from the middle of the patch as the viewer's are.
  let float32 = 0;
  for (const direction of sphere.slice(0, 500)) {
    const id = cellAt(direction, finestPatchLevel);
    const anchor = scaleVector(cellPoint(id, 0.5, 0.5), radius);
    for (const [s, t] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.3, 0.9]] as const) {
      const vertex = scaleVector(cellPoint(id, s, t), radius + 9_000);
      for (const axis of ['x', 'y', 'z'] as const) {
        const from = vertex[axis] - anchor[axis];
        float32 = Math.max(float32, Math.abs(Math.fround(from) - from));
      }
    }
  }
  let ulp = 1;
  while (radius + ulp / 2 !== radius) ulp /= 2;

  const steps = {vein: 45, cave: 118} as const;
  /** The formation cells that ground lying together today came from. */
  const formed = (points: readonly Vec3[], crust: number, step: number): number => {
    const found = new Set<string>();
    for (const point of points) {
      const then = planet.frames.toCrustFrame(point, crust, step);
      if (then !== null) found.add(patchIdToString(cellAt(then.direction, formationCellLevel)));
    }
    return found.size;
  };
  const jobs = [UPLAND, LOWLAND].map(id => {
    const domain = context.refinements.domain(id);
    const {samples} = domain.fields[0]!;
    const area = cellMeters(samples.level) ** 2 / 1e6;
    const counts = Array.from({length: domain.outlets.length}, () => 0);
    const own: Vec3[] = [];
    const bySubBasin: Vec3[][] = counts.map(() => []);
    for (let i = 0; i < samples.count; i++) {
      if (domain.own[i] === 0) continue;
      const direction = unitVector({x: samples.position[3 * i]!, y: samples.position[3 * i + 1]!, z: samples.position[3 * i + 2]!});
      own.push(direction);
      bySubBasin[domain.subBasin[i]!]!.push(direction);
      counts[domain.subBasin[i]!]!++;
    }
    const finer = 4 ** (planet.subBasinSampleLevel - samples.level);
    return {
      domain: id,
      globalSamples: planet.graph.domains.find(entry => entry.id === id)!.samples.length,
      areaKm2: own.length * area,
      samples: own.length,
      withHalo: samples.count,
      spacingMeters: samples.spacing,
      subBasins: counts.length,
      subBasinAreaKm2: spread(counts.map(count => count * area)),
      subBasinSamples: spread(counts.map(count => count * finer)),
      formationCells: {
        domain: formed(own, 1, steps.vein),
        perSubBasin: spread(bySubBasin.map(points => formed(points, 1, steps.vein)).filter(count => count > 0)),
      },
    };
  });

  const deposits = planet.deposits.map(placed => {
    const {deposit} = placed;
    const nodes = deposit.shape.kind === 'sheet' ? deposit.shape.trace : deposit.shape.nodes.map(({point}) => point);
    const points = nodes.map(point => pointDirection(point));
    const cell = patchIdToString(cellAt(pointDirection(deposit.anchor), formationCellLevel));
    const along = points.slice(1).flatMap((to, i) =>
      Array.from({length: 101}, (_, k) => {
        const from = points[i]!;
        const t = k / 100;
        return unitVector({x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t});
      }),
    );
    let lengthMeters = 0;
    if (deposit.shape.kind === 'sheet') for (let i = 1; i < points.length; i++) lengthMeters += metersBetween(points[i - 1]!, points[i]!);
    else for (const [from, to] of deposit.shape.links) lengthMeters += metersBetween(points[from]!, points[to]!);
    const crusts = [...new Set(placed.links.map(({crust}) => crust))];
    const today = planet.frames.toPresent(deposit.crust, deposit.owner.event.step, pointDirection(deposit.anchor));
    return {
      name: deposit.name,
      anchorCell: cell,
      cellOfTheAnchorToday: patchIdToString(cellAt(today.direction, formationCellLevel)),
      movedMeters: metersBetween(pointDirection(deposit.anchor), today.direction),
      lengthMeters,
      formationCellsCrossed: new Set(along.map(point => patchIdToString(cellAt(point, formationCellLevel)))).size,
      cellsHoldingItToday: new Set(
        crusts.length === 0 ? [] : along.flatMap(point => patchIdToString(cellAt(planet.frames.toPresent(deposit.crust, deposit.owner.event.step, point).direction, formationCellLevel))),
      ).size,
      piecesOfCrust: crusts.length,
    };
  });

  return {
    radiusMeters: radius,
    doubleSpacingAtTheSurfaceMeters: ulp,
    float32VertexErrorMeters: float32,
    finestPatchMeters: {mean: cellMeters(finestPatchLevel), ...cells(finestPatchLevel, sphere).side},
    finestQuadMeters: {mean: quadMeters(finestPatchLevel), ...cells(finestPatchLevel, sphere).quad},
    finestQuadAtTheCavesMeters: cells(finestPatchLevel, [place(0.86, 45.00055)]).quad,
    formationCellMeters: {mean: cellMeters(formationCellLevel), ...cells(formationCellLevel, sphere).side},
    bricks: {meters: brickMeters(parameters), indexAtTheSurface: Math.ceil(radius / brickMeters(parameters)), indexLimit: MAX_BRICK_INDEX},
    jobs,
    deposits,
  };
}

// ---------------------------------------------------------------------------------------------
// stages: what each tier really adds, and what the coast has

/** The planet with some stages held to nothing, reading the refinements it has anyway. */
function without(stages: readonly StageName[]): SurfaceContext {
  const limits = {...planet.limits};
  for (const stage of stages) limits[stage] = 1e-9;
  return {planet: {...planet, limits}, refinements: context.refinements};
}

/** Places in a handful of sub-basins of both domains: discs of ground 6 km wide. */
function discs(perDisc: number): Vec3[] {
  const middles = [[4.3, 44.3], [4.0, 45.9], [3.2, 45.1], [2.6, 43.9], [2.2, 46.0], [1.4, 44.5], [0.9, 45.0], [0.8, 46.0], [0.1, 44.2], [-0.3, 45.2]];
  return middles.flatMap(([latitude, longitude]) =>
    Array.from({length: perDisc}, (_, i) => {
      const reach = 3_000 * Math.sqrt((i + 0.5) / perDisc);
      const turn = i * Math.PI * (3 - Math.sqrt(5));
      return offset(place(latitude!, longitude!), reach * Math.cos(turn), reach * Math.sin(turn));
    }),
  );
}

function stages(): unknown {
  const difference = (a: Float64Array, b: Float64Array): ReturnType<typeof spread> => spread([...a].map((height, i) => Math.abs(height - b[i]!)));
  const local = discs(400);
  const full = heightsOf(local);
  // Both domains whole, on a 5 km grid. The level before the sub-basin cut-off has every octave of the
  // domain tier, and asks for no sub-basin.
  const grid: Vec3[] = [];
  for (let latitude = -1.4; latitude <= 4.9; latitude += 0.045) {
    for (let longitude = 43.3; longitude <= 46.7; longitude += 0.045) {
      const point = place(latitude, longitude);
      if (domainAt(planet, point) !== null) grid.push(point);
    }
  }
  const domainLevel = parameters.subBasinCutOffLevel - 1;
  const lod = (from: SurfaceContext): Float64Array => sampleSurfaceLod(grid, domainLevel, ['height'], from).height!;
  const {domainCutOffLevel, subBasinCutOffLevel} = parameters;

  // Down each meridian of the coast: the shore, and where the domain ends.
  const coast = Array.from({length: 13}, (_, i) => 43.6 + i * 0.2333).flatMap(longitude => {
    const points = line([-0.2, longitude], [-2.6, longitude], 4_800);
    const {seaLevelMeters} = planet.snapshot;
    const smooth = sampleSurfaceLod(points, domainLevel, ['height'], context).height!.map(height => height - seaLevelMeters);
    const edge = points.findIndex((point, k) => k > 0 && domainAt(planet, point) === null);
    const shore = smooth.findLastIndex((height, k) => k < edge && height > 0) + 1;
    if (edge < 0 || shore === 0) return [];
    const shelf = smooth.findIndex((height, k) => k > shore && height < -200);
    let step = 0;
    for (let k = edge - 20; k < edge + 20; k++) step = Math.max(step, Math.abs(smooth[k + 1]! - smooth[k]!));
    return [{
      longitude,
      shoreToEdgeMeters: metersBetween(points[shore]!, points[edge]!),
      shoreTo200MetersDeep: metersBetween(points[shore]!, points[shelf]!),
      depthAtEdgeMeters: -smooth[edge]!,
      steepestStepAtEdge: step / metersBetween(points[0]!, points[1]!),
    }];
  });
  // The seabed samples the coastal domain groups.
  const lowland = planet.graph.domains.find(({id}) => id === LOWLAND)!;
  const lastSamples = lowland.samples
    .map(({sample}) => planet.snapshot.samples.find(({id}) => id === sample)!.elevationMeters - planet.snapshot.seaLevelMeters)
    .filter(elevation => elevation < 0)
    .map(elevation => -elevation);
  return {
    omittedMeters: {
      declared: {domain: omittedMeters('domain', parameters), subBasin: omittedMeters('sub-basin', parameters)},
      subBasinTier: difference(full, heightsOf(local, without(['sub-basin', 'local']))),
      everyTier: difference(full, heightsOf(local, without(['domain', 'river', 'sub-basin', 'local']))),
      domainTierOverBothDomains: difference(lod(context), lod(without(['domain', 'river']))),
    },
    cutOffs: {
      ...deriveTierCutOffs(parameters),
      pixels: LEVELS.slice(3, 11).map(level => ({
        level,
        withoutDomain: visibleErrorPixels(omittedMeters('domain', parameters), level, parameters),
        withoutSubBasin: visibleErrorPixels(omittedMeters('sub-basin', parameters), level, parameters),
      })),
      inTheParameters: {domainCutOffLevel, subBasinCutOffLevel},
    },
    coast: {
      globalSpacingMeters: planet.globalSpacing,
      meridians: coast.length,
      shoreToEdgeInGlobalSamples: spread(coast.map(({shoreToEdgeMeters}) => shoreToEdgeMeters / planet.globalSpacing)),
      shoreTo200MetersDeepInGlobalSamples: spread(coast.map(({shoreTo200MetersDeep}) => shoreTo200MetersDeep / planet.globalSpacing)),
      depthOfTheLastSamplesMeters: spread(lastSamples),
      depthAtEdgeMeters: spread(coast.map(({depthAtEdgeMeters}) => depthAtEdgeMeters)),
      steepestSlopeAcrossTheEdge: Math.max(...coast.map(({steepestStepAtEdge}) => steepestStepAtEdge)),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// levels: what is left of the slice's features at each patch level

type Quad = {readonly corners: readonly Vec3[]; readonly s: number; readonly t: number};

/** The quad of a level that a place lies in, and where in it, found by halving. */
function quadAt(point: Vec3, level: number): Quad {
  const id = cellAt(point, level + quadLevels);
  const corners = [cellPoint(id, 0, 0), cellPoint(id, 1, 0), cellPoint(id, 0, 1), cellPoint(id, 1, 1)];
  const [origin, east, north] = [corners[0]!, corners[1]!, corners[2]!];
  // Quads are parallelograms to a part in a thousand, so two dot products place a point in one.
  const minus = (a: Vec3, b: Vec3): Vec3 => ({x: a.x - b.x, y: a.y - b.y, z: a.z - b.z});
  const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
  const [u, v, w] = [minus(east, origin), minus(north, origin), minus(point, origin)];
  const [uu, uv, vv, wu, wv] = [dot(u, u), dot(u, v), dot(v, v), dot(w, u), dot(w, v)];
  const determinant = uu * vv - uv * uv;
  const within = (value: number): number => Math.min(1, Math.max(0, value));
  return {corners, s: within((wu * vv - wv * uv) / determinant), t: within((wv * uu - wu * uv) / determinant)};
}

/** The ground as the triangles of a level have it. */
function drawn(points: readonly Vec3[], level: number): {heights: number[]; materials: readonly number[][]} {
  const quads = points.map(point => quadAt(point, level));
  const {height, material} = sampleSurfaceLod(quads.flatMap(({corners}) => corners), level, ['height', 'material'], context);
  return {
    heights: quads.map(({s, t}, i) => {
      const [a, b, c, d] = [height![4 * i]!, height![4 * i + 1]!, height![4 * i + 2]!, height![4 * i + 3]!];
      return s + t <= 1 ? a + (b - a) * s + (c - a) * t : d + (c - d) * (1 - s) + (b - d) * (1 - t);
    }),
    materials: quads.map((_, i) => [0, 1, 2, 3].map(k => material![4 * i + k]!)),
  };
}

const SEDIMENT = materialCode('sediment');
const ORE = materialCode('ore');

function levels(): unknown {
  // The river on land in the lowland, and the ground 2 km to each side of it, beyond its valley.
  const course = planet.rivers
    .filter(({a}) => a.z / radius > Math.sin((0.1 * Math.PI) / 180) && a.z / radius < Math.sin((1.6 * Math.PI) / 180))
    .map(({a, b}) => ({
      middle: unitVector({x: a.x + b.x, y: a.y + b.y, z: a.z + b.z}),
      along: unitVector({x: b.x - a.x, y: b.y - a.y, z: b.z - a.z}),
    }));
  const beds = course.map(({middle}) => middle);
  const banks = course.flatMap(({middle, along}) => {
    const {a, b} = tangentFrame(middle);
    const [east, north] = [along.x * a.x + along.y * a.y + along.z * a.z, along.x * b.x + along.y * b.y + along.z * b.z];
    return [2_000, -2_000].map(metres => offset(middle, -north * metres, east * metres));
  });
  const depth = (bed: ArrayLike<number>, bank: ArrayLike<number>): number =>
    beds.reduce((sum, _, i) => sum + (bank[2 * i]! + bank[2 * i + 1]!) / 2 - bed[i]!, 0) / beds.length;
  const trueDepth = depth(heightsOf(beds), heightsOf(banks));

  // The vein where it comes out at the ground: the middle of the ore across its trace.
  const vein = planet.deposits.find(({deposit}) => deposit.name === 'Split vein')!;
  const outcrops: {crust: number; point: Vec3}[] = [];
  for (const crust of [2, 3]) {
    const links = vein.links.filter(link => link.crust === crust);
    // Of each side's links, the part that is on it: the rift has taken the rest.
    for (const {from, to} of links) {
      for (let i = 0; i < 6; i++) {
        const t = (i + 0.5) / 6;
        const point = unitVector({x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t});
        if (planet.frames.crustAt(point) !== crust) continue;
        const across = Array.from({length: 1_201}, (_, k) => offset(point, 0, k - 600));
        const ore = [...sampleSurfaceBatch(across, ['material'], context).material!].map(code => code === ORE);
        const [first, last] = [ore.indexOf(true), ore.lastIndexOf(true)];
        if (first >= 0) outcrops.push({crust, point: across[Math.floor((first + last) / 2)]!});
      }
    }
  }

  // The fault: whether the rock at the ground differs between its two sides.
  const [fault] = planet.faults;
  const trace = fault!.trace.slice(1).flatMap((to, i) => {
    const from = fault!.trace[i]!;
    const along = unitVector({x: to.x - from.x, y: to.y - from.y, z: to.z - from.z});
    return Array.from({length: 40}, (_, k) => {
      const t = (k + 0.5) / 40;
      return {middle: unitVector({x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t}), along};
    });
  });
  const contrast = (level: number, metres: number): number[] => {
    const sides = trace.flatMap(({middle, along}) => {
      const {a, b} = tangentFrame(middle);
      const [east, north] = [along.x * a.x + along.y * a.y + along.z * a.z, along.x * b.x + along.y * b.y + along.z * b.z];
      return [metres, -metres].map(away => offset(middle, -north * away, east * away));
    });
    const {material} = sampleSurfaceLod(sides, level, ['material'], context);
    return trace.flatMap((_, i) => (material![2 * i] !== material![2 * i + 1] ? [i] : []));
  };
  const seen = contrast(finestPatchLevel, 30);

  // The cave's mouth: quads of the ground that are left open for the bricks.
  const cave = planet.deposits.find(({deposit}) => deposit.name === 'Drained cave')!;
  const mouth = unitVector(cave.links[0]!.from);

  // The shore, along meridians: how far from the true one a level draws it.
  const meridians = [43.8, 44.4, 45.4, 46.2].map(longitude => {
    const points = line([-0.2, longitude], [-0.9, longitude], 700);
    const heights = sampleSurfaceLod(points, parameters.subBasinCutOffLevel, ['height'], context).height!;
    const near = points[heights.findLastIndex(height => height > 0) + 1]!;
    return Array.from({length: 801}, (_, k) => offset(near, 0, 4_000 - 10 * k));
  });
  const shoreOf = (heights: ArrayLike<number>): number => {
    for (let k = heights.length - 1; k >= 0; k--) if (heights[k]! > 0) return k;
    return NaN;
  };
  const trueShores = meridians.map(points => shoreOf(heightsOf(points)));

  const ground = discs(40);
  const trueGround = heightsOf(ground);
  return {
    river: {points: beds.length, depthMeters: trueDepth},
    vein: {outcrops: outcrops.length, west: outcrops.filter(({crust}) => crust === 2).length, east: outcrops.filter(({crust}) => crust === 3).length},
    fault: {points: trace.length, withDifferentRockAtTheGround: seen.length},
    levels: LEVELS.map(level => {
      const {heights: bed, materials} = drawn(beds, level);
      const away = Math.max(30, quadMeters(level));
      const both = new Set(contrast(level, away));
      const id = cellAt(mouth, level);
      const patches = level < 9 ? [id] : [id, ...cellNeighbors(id).flatMap(next => (next.kind === 'cell' ? [next.id] : []))];
      const open = patches.reduce((sum, patch) => sum + requestPatch(patch, PATCH_CHANNELS, context).material!.reduce((n, code) => n + (code === 0 ? 1 : 0), 0), 0);
      const lod = drawn(ground, level).heights.map((height, i) => Math.abs(height - trueGround[i]!));
      const ore = drawn(outcrops.map(({point}) => point), level).materials.map(corners => corners.includes(ORE));
      const shores = meridians.map((points, i) => Math.abs(shoreOf(drawn(points, level).heights) - trueShores[i]!) * 10);
      return {
        level,
        quadMeters: quadMeters(level),
        /** The river's valley, as a share of its true depth below the ground around it. */
        valleyDepth: depth(bed, drawn(banks, level).heights) / trueDepth,
        /** The share of the river's length where a corner of the quad over it is under water. */
        riverChannel: materials.filter(corners => corners.includes(SEDIMENT)).length / beds.length,
        /** The share of the vein's outcrops that a corner of the quad over them hits. */
        vein: ore.filter(Boolean).length / outcrops.length,
        /** The share of the fault's length with different rock on its two sides that still shows it. */
        fault: seen.filter(i => both.has(i)).length / seen.length,
        openCornersAtTheMouth: open,
        shoreMeters: spread(shores.filter(Number.isFinite)).median,
        errorMeters: spread(lod),
        errorPixels: (8 * spread(lod).p95) / quadMeters(level),
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// caves: how narrow a passage the voxels hold

/** Reads voxels by the place they are asked for, from the bricks a client would be sent. */
function voxels(of: SurfaceContext): (point: Position) => number {
  const known = new Map<string, Float64Array>();
  const {brickVoxels} = parameters;
  return at => {
    const id = brickAt(at, parameters);
    const name = brickIdToString(id);
    let density = known.get(name);
    if (density === undefined) {
      density = requestBrick(id, ['density'], {...of, edits: NO_EDITS}).density!;
      known.set(name, density);
    }
    const origin = brickOrigin(id, parameters);
    const [i, j, k] = [at.x - origin.x, at.y - origin.y, at.z - origin.z].map(value => Math.floor(value / voxelMeters)) as [number, number, number];
    return density[(k * brickVoxels + j) * brickVoxels + i]!;
  };
}

/** Further than this from its axis no passage has a wall: the place is in the open. */
const NO_WALL_METERS = 15;

type Passage = {readonly from: Position; readonly to: Position; readonly a: number; readonly b: number};

/** The passages of a cavity today, planet-fixed, with the radius at each end. */
function passagesOf({deposit}: PlacedDeposit, of: Planet): Passage[] {
  if (deposit.shape.kind !== 'passages') throw new Error('not a cavity');
  const nodes = deposit.shape.nodes.map(node => {
    const {direction, upliftMeters} = of.frames.toPresent(deposit.crust, deposit.owner.event.step, pointDirection(node.point));
    return {at: scaleVector(direction, radius + node.elevationMeters + upliftMeters), width: node.radiusMeters};
  });
  return deposit.shape.links.map(([from, to]) => ({from: nodes[from]!.at, to: nodes[to]!.at, a: nodes[from]!.width, b: nodes[to]!.width}));
}

/** Measures every passage of a cavity across its axis, in the voxels the bricks are made of. */
function acrossPassages(of: SurfaceContext, density: (point: Position) => number, name: string): {narrowestVoxels: number; medianVoxels: number; connected: boolean; densityOnTheAxis: number; places: number} {
  const placed = of.planet.deposits.find(({deposit}) => deposit.name === name)!;
  const widths: number[] = [];
  let connected = true;
  let worst = 0;
  for (const {from, to, a, b} of passagesOf(placed, of.planet)) {
    const run = {x: to.x - from.x, y: to.y - from.y, z: to.z - from.z};
    const length = length3(run.x, run.y, run.z);
    const {a: right, b: up} = tangentFrame(unitVector(run));
    // Clear of the chambers and the mouth at the ends.
    const [start, end] = [a + 2, length - b - 2];
    for (let along = start; along <= end; along += 0.25) {
      const t = along / length;
      const axis = {x: from.x + run.x * t, y: from.y + run.y * t, z: from.z + run.z * t};
      worst = Math.max(worst, density(axis));
      let least = Infinity;
      for (let turn = 0; turn < 8; turn++) {
        const [c, s] = [Math.cos((turn * Math.PI) / 8), Math.sin((turn * Math.PI) / 8)];
        const clear = (sign: number): number => {
          for (let out = 0; out < NO_WALL_METERS; out += 0.05) {
            const far = sign * out;
            if (density({x: axis.x + far * (c * right.x + s * up.x), y: axis.y + far * (c * right.y + s * up.y), z: axis.z + far * (c * right.z + s * up.z)}) >= 0.5) return out;
          }
          return NO_WALL_METERS;
        };
        least = Math.min(least, clear(1) + clear(-1));
      }
      widths.push(least / voxelMeters);
    }
    connected &&= joined(density, from, to, start, end, Math.max(a, b));
  }
  return {narrowestVoxels: spread(widths).min, medianVoxels: spread(widths).median, connected, densityOnTheAxis: worst, places: widths.length};
}

/** True when open voxels lead from one end of a passage to the other through shared faces. */
function joined(density: (point: Position) => number, from: Position, to: Position, start: number, end: number, width: number): boolean {
  const run = {x: to.x - from.x, y: to.y - from.y, z: to.z - from.z};
  const length = length3(run.x, run.y, run.z);
  const unit = {x: run.x / length, y: run.y / length, z: run.z / length};
  const at = (along: number): Position => ({x: from.x + unit.x * along, y: from.y + unit.y * along, z: from.z + unit.z * along});
  const voxel = ({x, y, z}: Position): [number, number, number] => [Math.floor(x / voxelMeters), Math.floor(y / voxelMeters), Math.floor(z / voxelMeters)];
  const first: [number, number, number][] = [];
  for (let along = start; along < start + 1; along += 0.1) if (density(at(along)) < 0.5) first.push(voxel(at(along)));
  const reached = new Set(first.map(String));
  const waiting = [...first];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const centre = {x: (next[0] + 0.5) * voxelMeters, y: (next[1] + 0.5) * voxelMeters, z: (next[2] + 0.5) * voxelMeters};
    const far = {x: centre.x - from.x, y: centre.y - from.y, z: centre.z - from.z};
    const along = far.x * unit.x + far.y * unit.y + far.z * unit.z;
    if (along >= end - 1) return true;
    const aside = Math.sqrt(Math.max(0, far.x ** 2 + far.y ** 2 + far.z ** 2 - along ** 2));
    if (along < start - 2 || aside > width + 1) continue;
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      const beside: [number, number, number] = [next[0] + dx, next[1] + dy, next[2] + dz];
      if (reached.has(String(beside))) continue;
      reached.add(String(beside));
      if (density({x: (beside[0] + 0.5) * voxelMeters, y: (beside[1] + 0.5) * voxelMeters, z: (beside[2] + 0.5) * voxelMeters}) < 0.5) waiting.push(beside);
    }
  }
  return false;
}

/** The slice with every passage of its cavities made as wide as asked. */
function withPassages(widthMeters: number): SurfaceContext {
  type Draft = {deposits: {shape: {kind: string; nodes?: {radiusMeters: number}[]}}[]};
  const data = structuredClone(SLICE_DATA.snapshot) as unknown as Draft;
  for (const {shape} of data.deposits) for (const node of shape.nodes ?? []) node.radiusMeters = widthMeters / 2;
  return surfaceContext(openPlanet(SLICE_DESCRIPTOR, readSnapshot(data), SLICE_DRAINAGE), context.store);
}

function caves(): unknown {
  const names = ['Drained cave', 'Flooded cavity'];
  const written = voxels(context);
  const asWritten = names.map(name => {
    const placed = planet.deposits.find(({deposit}) => deposit.name === name)!;
    const narrowest = Math.min(...passagesOf(placed, planet).flatMap(({a, b}) => [2 * a, 2 * b]));
    return {name, narrowestNodeMeters: narrowest, ...acrossPassages(context, written, name)};
  });
  // The snapshot takes no passage under a metre.
  const widths = [1, 1.5, 2, 2.5, 3].map(widthMeters => {
    const of = withPassages(widthMeters);
    const density = voxels(of);
    return {widthMeters, widthVoxels: widthMeters / voxelMeters, cavities: names.map(name => ({name, ...acrossPassages(of, density, name)}))};
  });
  return {voxelMeters, asWritten, widths};
}

const sections = {sizes, stages, levels, caves};
const name = option('section', 'sizes');
if (!(name in sections)) throw new Error(`unknown --section ${name}`);
report(sections[name as keyof typeof sections]());
