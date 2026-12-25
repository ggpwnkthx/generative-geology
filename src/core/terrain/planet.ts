// A planet opened for local generation: the snapshot and the drainage graph checked against each
// other, with everything that does not depend on a place worked out once.
//
// An opened planet is immutable and holds no result of generation, so it can be kept for as long
// as it is useful, or built again, without changing a byte of any product.
import type {Hash128} from '../random/hash.ts';
import {latticeKey} from '../random/lattice.ts';
import {assertGeneratable, type PlanetDescriptor, type ProfileParameters} from '../parameters.ts';
import {pow} from '../math/exponential.ts';
import type {Vec3} from '../partition/geometry.ts';
import {domainDivides, type Divides} from '../drainage/divides.ts';
import {assertGraphMatches, type DrainageGraph} from '../drainage/graph.ts';
import {assertNetworkDomains} from '../drainage/networks.ts';
import {riverCourses, riverPieces, type RiverCourse, type RiverPiece} from '../drainage/river.ts';
import {assertDeposits} from '../snapshot/deposits.ts';
import type {EventId, GlobalSnapshot} from '../snapshot/format.ts';
import {placeDeposits, type PlacedDeposit} from '../deposits/place.ts';
import {crustFrames, pointDirection, type Frames} from '../snapshot/frames.ts';
import {SnapshotError} from '../snapshot/schema.ts';
import {FEATURE_KINDS} from './features.ts';
import {stageLimits, type StageLimits} from './stages.ts';
import {quadLevelsPerPatch} from './tiers.ts';

/** One octave of noise: it can be drawn from quads the size of a cell at `level` on. */
export type Octave = {
  readonly level: number;
  readonly wavelength: number;
  readonly amplitude: number;
  readonly key: Hash128;
};

/** A fault's trace today, at the planet's radius. */
export type PresentFault = {
  readonly event: EventId;
  readonly trace: readonly Vec3[];
  readonly throwMeters: number;
  readonly reachMeters: number;
};

export type Planet = {
  readonly descriptor: PlanetDescriptor;
  readonly parameters: ProfileParameters;
  readonly snapshot: GlobalSnapshot;
  readonly graph: DrainageGraph;
  readonly frames: Frames;
  readonly limits: StageLimits;
  /** Metres. */
  readonly radius: number;
  /** Metres between global samples. */
  readonly globalSpacing: number;
  /** The quadtree levels whose cell centres are the samples of the two refinement jobs. */
  readonly domainSampleLevel: number;
  readonly subBasinSampleLevel: number;
  /** Position, elevation and crust age of every global sample, five numbers each. */
  readonly samples: Float64Array;
  /** Detail octaves by the stage they belong to, and those of open ground, longest first. */
  readonly octaves: {
    readonly domain: readonly Octave[];
    readonly subBasin: readonly Octave[];
    readonly local: readonly Octave[];
    readonly open: readonly Octave[];
  };
  /** Unit vector along the spreading ridge. */
  readonly grain: Vec3;
  readonly divides: Divides;
  readonly courses: readonly RiverCourse[];
  readonly rivers: readonly RiverPiece[];
  readonly faults: readonly PresentFault[];
  /** Every deposit, in order of age. */
  readonly deposits: readonly PlacedDeposit[];
};

/** Metres between cell centres at a level, on average. */
export function levelSpacing(level: number, radius: number): number {
  return (Math.sqrt((4 * Math.PI) / 6) * radius) / (1 << level);
}

/** The level whose spacing is nearest to a distance, as a ratio. */
export function levelOfSpacing(meters: number, radius: number): number {
  for (let level = 0; level < 28; level++) {
    const spacing = levelSpacing(level, radius);
    if (spacing <= meters * Math.SQRT2) return level;
  }
  throw new RangeError(`no quadtree level has samples ${meters} m apart`);
}

/**
 * Metres of relief an octave adds. Short waves are nearly as steep as natural hillsides; long ones
 * flatten out, because relief that wide belongs to the global model.
 */
function octaveAmplitude(wavelength: number): number {
  return (0.024 * wavelength) / pow(1 + wavelength / 1500, 0.8);
}

/**
 * Checks and prepares a planet.
 *
 * @throws {SnapshotError} when the snapshot, the graph and the descriptor do not belong together.
 * @throws {Error} when this build cannot generate the descriptor.
 */
export function openPlanet(descriptor: PlanetDescriptor, snapshot: GlobalSnapshot, graph: DrainageGraph): Planet {
  assertGeneratable(descriptor);
  return preparePlanet(descriptor, snapshot, graph);
}

/** `openPlanet` without the check that this bundle ships the parameters, for tests that vary one. */
export function preparePlanet(descriptor: PlanetDescriptor, snapshot: GlobalSnapshot, graph: DrainageGraph): Planet {
  const {parameters, seed, generatorVersion} = descriptor;
  if (snapshot.profile !== parameters.name) {
    throw new SnapshotError(`a ${snapshot.profile} snapshot cannot be opened as a ${parameters.name} planet`);
  }
  assertGraphMatches(graph, snapshot);
  assertDeposits(snapshot, parameters.formationCellLevel);
  const radius = parameters.planetRadiusMeters;
  const globalSpacing = Math.sqrt((4 * Math.PI) / parameters.globalSamples) * radius;
  const domainSampleLevel = levelOfSpacing(parameters.domainSpacingMeters, radius);
  const subBasinSampleLevel = levelOfSpacing(parameters.subBasinSpacingMeters, radius);
  const finest = parameters.finestPatchLevel + quadLevelsPerPatch(parameters);
  if (!(domainSampleLevel < subBasinSampleLevel && subBasinSampleLevel < finest)) {
    throw new RangeError('each tier must be finer than the one before it');
  }

  const octaves = (featureKind: number, from: number, to: number): Octave[] => {
    const list: Octave[] = [];
    for (let level = from; level <= to; level++) {
      const wavelength = 2 * levelSpacing(level, radius);
      const key = latticeKey({seed, generatorVersion, featureKind, octave: level});
      list.push({level, wavelength, amplitude: octaveAmplitude(wavelength), key});
    }
    return list;
  };
  let longest = 0;
  while (2 * levelSpacing(longest, radius) > globalSpacing) longest++;

  const samples = new Float64Array(5 * snapshot.samples.length);
  const seen = new Set<number>();
  snapshot.samples.forEach((sample, i) => {
    if (seen.has(sample.id)) throw new SnapshotError(`global sample ${sample.id} is listed twice`);
    seen.add(sample.id);
    const direction = pointDirection(sample.point);
    samples[5 * i] = direction.x * radius;
    samples[5 * i + 1] = direction.y * radius;
    samples[5 * i + 2] = direction.z * radius;
    samples[5 * i + 3] = sample.elevationMeters;
    samples[5 * i + 4] = sample.crustAgeSteps;
  });

  const ridgeFrom = pointDirection(snapshot.ridge[0]);
  const ridgeTo = pointDirection(snapshot.ridge[1]);
  const along = {x: ridgeTo.x - ridgeFrom.x, y: ridgeTo.y - ridgeFrom.y, z: ridgeTo.z - ridgeFrom.z};
  const ridgeLength = Math.sqrt(along.x * along.x + along.y * along.y + along.z * along.z);
  if (!(ridgeLength > 0)) throw new SnapshotError('the spreading ridge needs two different points');

  const frames = crustFrames(snapshot);
  const courses = riverCourses(graph, seed, generatorVersion);
  const faults: PresentFault[] = [];
  for (const event of snapshot.events) {
    if (event.kind !== 'fault') continue;
    const trace = event.trace.map(point => {
      const {direction} = frames.toPresent(event.crust, event.id.step, pointDirection(point));
      return {x: direction.x * radius, y: direction.y * radius, z: direction.z * radius};
    });
    faults.push({event: event.id, trace, throwMeters: event.throwMeters, reachMeters: event.reachMeters});
  }

  const planet: Planet = {
    descriptor,
    parameters,
    snapshot,
    graph,
    frames,
    limits: stageLimits(parameters.name),
    radius,
    globalSpacing,
    domainSampleLevel,
    subBasinSampleLevel,
    samples,
    octaves: {
      domain: octaves(FEATURE_KINDS.detailNoise, longest, domainSampleLevel),
      subBasin: octaves(FEATURE_KINDS.detailNoise, domainSampleLevel + 1, subBasinSampleLevel),
      local: octaves(FEATURE_KINDS.detailNoise, subBasinSampleLevel + 1, finest),
      open: octaves(FEATURE_KINDS.openNoise, longest, finest),
    },
    grain: {x: along.x / ridgeLength, y: along.y / ridgeLength, z: along.z / ridgeLength},
    divides: domainDivides(snapshot, graph, radius, globalSpacing, seed, generatorVersion),
    courses,
    rivers: riverPieces(courses, radius),
    faults,
    deposits: placeDeposits(snapshot, frames, faults, radius, parameters.formationCellLevel),
  };
  assertNetworkDomains(planet);
  return planet;
}
