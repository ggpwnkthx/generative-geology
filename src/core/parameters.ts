// Parameter profiles and the planet descriptor.
//
// BUILD_PLAN.md, "Decisions": each generatorVersion ships two named parameter sets, `release` and
// `dev`, in the same bundle, and the profile is part of the descriptor and therefore of planetId —
// a `dev` world is a different planet, not a cheaper run of the same one. This module is that
// bundle: the two sets, the descriptor that carries one of them, and the hash that names the
// planet.
//
// The values are the provisional ones from docs/numbers.md and its profiles table, and each
// comment names the sprint that owns the row. They are parameters, not claims: this sprint
// confirms no number, and a later sprint that changes one changes the descriptor and therefore
// every planetId made from it, which is the point — sizes and sample counts decide the planet.
//
// `planetId` covers the profile's name *and* its values. Within one generatorVersion the name
// alone would be enough, but hashing the values means a parameter that changes without a version
// bump cannot silently keep an old planet's identity.
import {CanonicalReader, CanonicalWriter, DecodingError, EncodingError} from './encoding/bytes.ts';
import {contentHash} from './encoding/hash.ts';

/**
 * The version of the core this build develops.
 *
 * It pins the projection, the numeric rules, the hash algorithm and every generation stage. The
 * first permanent version is minted with the generator bundle at the milestone 10 release; until
 * then every world is disposable, so this string may change freely.
 */
export const GENERATOR_VERSION = '0.1.0';

/** The named parameter sets, in the order they are documented. */
export const PROFILE_NAMES = ['release', 'dev'] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];

/**
 * Every parameter, in the order the descriptor encodes them.
 *
 * The order is part of the encoding contract: a new parameter is appended and bumps
 * DESCRIPTOR_VERSION, so an old decoder refuses bytes it would misread.
 */
export const PARAMETER_FIELDS = [
  'planetRadiusMeters',
  'globalSamples',
  'historySteps',
  'historyStepYears',
  'globalSamplesPerDomain',
  'domainAreaKm2',
  'domainSpacingMeters',
  'domainJobSamples',
  'subBasinAreaKm2',
  'subBasinSpacingMeters',
  'subBasinJobSamples',
  'domainCutOffLevel',
  'subBasinCutOffLevel',
  'patchQuads',
  'finestPatchLevel',
  'formationCellLevel',
  'brickVoxels',
  'voxelMeters',
  'brickLevel',
  'maxEditReachBricks',
  'rebuiltProductsRadiusMeters',
] as const;

export type ParameterField = (typeof PARAMETER_FIELDS)[number];

/** One named parameter set. The name travels with the values so a descriptor is self-contained. */
export type ProfileParameters = {readonly name: ProfileName} & {readonly [K in ParameterField]: number};

/** The `release` profile: the planet the numbers table describes. */
export const RELEASE_PARAMETERS: ProfileParameters = {
  name: 'release',
  /** Planet radius — docs/numbers.md, confirmed in sprint 07. */
  planetRadiusMeters: 6_371_000,
  /** Global samples — estimated in sprint 05, confirmed in 14. */
  globalSamples: 500_000,
  /** History — estimated in sprint 05, confirmed in 14. */
  historySteps: 125,
  historyStepYears: 2_000_000,
  /** Profiles table: about 32 global samples outline a release domain. */
  globalSamplesPerDomain: 32,
  /** Drainage domain — confirmed in sprint 07. */
  domainAreaKm2: 32_000,
  domainSpacingMeters: 1_100,
  domainJobSamples: 27_000,
  /** Sub-basin — confirmed in sprint 07. */
  subBasinAreaKm2: 1_000,
  subBasinSpacingMeters: 140,
  subBasinJobSamples: 52_000,
  /** Tier cut-offs — provisional; the levels follow from amplitude limits in sprints 07 and 14. */
  domainCutOffLevel: 6,
  subBasinCutOffLevel: 8,
  /** Render patch — confirmed in sprint 07. */
  patchQuads: 64,
  finestPatchLevel: 17,
  /** Formation cell — confirmed in sprint 07. */
  formationCellLevel: 7,
  /** Excavation brick — confirmed in sprint 07. */
  brickVoxels: 32,
  voxelMeters: 0.5,
  /** The prototype has one lattice level; the field is reserved and fixed at 0. */
  brickLevel: 0,
  /** Edit limits — provisional; estimated in sprint 09, confirmed in 22. */
  maxEditReachBricks: 8,
  rebuiltProductsRadiusMeters: 48,
};

/**
 * The `dev` profile: a coarser planet, not a cheaper run of the same one.
 *
 * At 60,000 global samples it cannot hold both release invariants at once, so it relaxes the
 * spacing and the domain area instead; the profiles table in docs/numbers.md states the
 * consequences. Its tier cut-off levels are *not* derived yet — sprint 07 derives them from the
 * `dev` amplitude limits — so they carry the release levels for now and are expected to change.
 */
export const DEV_PARAMETERS: ProfileParameters = {
  name: 'dev',
  planetRadiusMeters: 6_371_000,
  globalSamples: 60_000,
  historySteps: 125,
  historyStepYears: 2_000_000,
  globalSamplesPerDomain: 16,
  domainAreaKm2: 136_000,
  domainSpacingMeters: 2_200,
  domainJobSamples: 28_000,
  subBasinAreaKm2: 1_000,
  subBasinSpacingMeters: 140,
  subBasinJobSamples: 52_000,
  // Not derived yet: sprint 07 replaces these with levels derived from the `dev` amplitude limits.
  domainCutOffLevel: 6,
  subBasinCutOffLevel: 8,
  patchQuads: 64,
  finestPatchLevel: 17,
  formationCellLevel: 7,
  brickVoxels: 32,
  voxelMeters: 0.5,
  brickLevel: 0,
  maxEditReachBricks: 8,
  rebuiltProductsRadiusMeters: 48,
};

/** Every profile this bundle ships, by name. */
export const PROFILES: Record<ProfileName, ProfileParameters> = {
  release: RELEASE_PARAMETERS,
  dev: DEV_PARAMETERS,
};

/** True when the text names a profile this bundle ships. */
export function isProfileName(text: string): text is ProfileName {
  return (PROFILE_NAMES as readonly string[]).includes(text);
}

/** The parameters of a profile. */
export function profileParameters(name: ProfileName): ProfileParameters {
  const parameters = PROFILES[name];
  if (parameters === undefined) throw new Error(`unknown profile "${String(name)}"`);
  return parameters;
}

/**
 * A planet: its seed, the generator version that made it, and the parameters it was made with.
 *
 * BUILD_PLAN.md, "Data and API": the seed is text hashed as UTF-8, normalized once by
 * src/core/seed.ts and stored as bytes, so the descriptor holds bytes rather than text.
 */
export type PlanetDescriptor = {
  /** The normalized seed bytes, exactly as `normalizeSeed` returned them. */
  readonly seed: Uint8Array;
  readonly generatorVersion: string;
  readonly parameters: ProfileParameters;
};

/** The version of the descriptor layout below. */
export const DESCRIPTOR_VERSION = 1;

/** The first field of an encoded descriptor, so a decoder can tell what it is holding. */
const DESCRIPTOR_TAG = 'planetary-geology/planet-descriptor';

/**
 * The canonical bytes of a descriptor.
 *
 * @throws {EncodingError} for an unknown profile, a seed that is not a byte string, or a
 * parameter that is NaN or negative zero.
 */
export function encodeDescriptor(descriptor: PlanetDescriptor): Uint8Array {
  const {parameters} = descriptor;
  if (!isProfileName(parameters.name)) {
    throw new EncodingError(`unknown profile "${String(parameters.name)}"`);
  }
  if (typeof descriptor.generatorVersion !== 'string' || descriptor.generatorVersion === '') {
    throw new EncodingError('a descriptor needs a generator version');
  }
  const writer = new CanonicalWriter();
  writer.text(DESCRIPTOR_TAG);
  writer.u32(DESCRIPTOR_VERSION);
  writer.bytes(descriptor.seed);
  writer.text(descriptor.generatorVersion);
  writer.text(parameters.name);
  for (const field of PARAMETER_FIELDS) writer.f64(parameters[field]);
  return writer.finish();
}

/**
 * Decodes a descriptor.
 *
 * The bytes are read as written: a descriptor that names a version or a parameter set this build
 * does not ship decodes successfully and is refused later by `assertGeneratable`, so a stored
 * world can be read back without pretending this build can generate it.
 *
 * @throws {DecodingError} for bytes that are not a descriptor, a version this build does not know,
 * an unknown profile name, or a field that is not canonical.
 */
export function decodeDescriptor(bytes: Uint8Array): PlanetDescriptor {
  const reader = new CanonicalReader(bytes);
  const tag = reader.text();
  if (tag !== DESCRIPTOR_TAG) {
    throw new DecodingError(`not a planet descriptor: tag is "${tag}"`);
  }
  const version = reader.u32();
  if (version !== DESCRIPTOR_VERSION) {
    throw new DecodingError(`descriptor version ${version} is not the version ${DESCRIPTOR_VERSION} this build writes`);
  }
  const seed = reader.bytes();
  const generatorVersion = reader.text();
  const name = reader.text();
  if (!isProfileName(name)) {
    throw new DecodingError(`unknown profile "${name}"`);
  }
  const values: Record<string, number> = {};
  for (const field of PARAMETER_FIELDS) values[field] = reader.f64();
  reader.end();
  return {
    seed,
    generatorVersion,
    parameters: {name, ...(values as {[K in ParameterField]: number})} as ProfileParameters,
  };
}

/** True when two parameter sets are the same set: same name and same value for every field. */
export function parametersEqual(a: ProfileParameters, b: ProfileParameters): boolean {
  if (a.name !== b.name) return false;
  for (const field of PARAMETER_FIELDS) {
    if (a[field] !== b[field]) return false;
  }
  return true;
}

/**
 * Refuses a descriptor this build cannot generate.
 *
 * @throws {Error} when the generator version is not this build's, or the parameters are not the
 * ones this bundle ships for that profile.
 */
export function assertGeneratable(descriptor: PlanetDescriptor): void {
  if (descriptor.generatorVersion !== GENERATOR_VERSION) {
    throw new Error(
      `descriptor names generator version ${descriptor.generatorVersion}; this build generates ${GENERATOR_VERSION}`,
    );
  }
  if (!isProfileName(descriptor.parameters.name)) {
    throw new Error(`unknown profile "${String(descriptor.parameters.name)}"`);
  }
  if (!parametersEqual(descriptor.parameters, profileParameters(descriptor.parameters.name))) {
    throw new Error(`descriptor parameters are not the ${descriptor.parameters.name} profile this bundle ships`);
  }
}

/** The identifier of a planet: SHA-256 of its canonical descriptor bytes, as hexadecimal. */
export function planetId(descriptor: PlanetDescriptor): string {
  return contentHash(encodeDescriptor(descriptor));
}

/** The descriptor of a seed and profile on this build. */
export function describePlanet(seed: Uint8Array, profile: ProfileName): PlanetDescriptor {
  return {seed, generatorVersion: GENERATOR_VERSION, parameters: profileParameters(profile)};
}
