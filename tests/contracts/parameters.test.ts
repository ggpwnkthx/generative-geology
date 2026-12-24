// Parameter profiles, the descriptor and planetId.
//
// BUILD_PLAN.md: each generatorVersion ships two named sets, `release` and `dev`, in the same
// bundle, and the profile is part of the descriptor and therefore of planetId — a `dev` world is a
// different planet, and the two are never compared.
import {describe, expect, test} from 'bun:test';
import {
  DecodingError,
  DEV_PARAMETERS,
  DEV_SEED,
  EncodingError,
  GENERATOR_VERSION,
  PARAMETER_FIELDS,
  PROFILES,
  PROFILE_NAMES,
  RELEASE_PARAMETERS,
  assertGeneratable,
  decodeDescriptor,
  describePlanet,
  encodeDescriptor,
  isProfileName,
  normalizeSeed,
  parametersEqual,
  planetId,
  profileParameters,
  type PlanetDescriptor,
  type ProfileParameters,
} from '@planet/core';

const seed = normalizeSeed(DEV_SEED);

function withParameter(base: ProfileParameters, field: (typeof PARAMETER_FIELDS)[number], value: number): ProfileParameters {
  return {...base, [field]: value};
}

describe('profiles', () => {
  test('the bundle ships exactly the two named sets', () => {
    expect([...PROFILE_NAMES]).toEqual(['release', 'dev']);
    expect(Object.keys(PROFILES).sort()).toEqual(['dev', 'release']);
    expect(isProfileName('release')).toBe(true);
    expect(isProfileName('dev')).toBe(true);
    expect(isProfileName('staging')).toBe(false);
    expect(isProfileName('')).toBe(false);
    expect(profileParameters('dev')).toBe(DEV_PARAMETERS);
    expect(profileParameters('release')).toBe(RELEASE_PARAMETERS);
  });

  test('every parameter is a finite number in both profiles', () => {
    for (const name of PROFILE_NAMES) {
      const parameters = profileParameters(name);
      expect(parameters.name).toBe(name);
      for (const field of PARAMETER_FIELDS) {
        expect(typeof parameters[field]).toBe('number');
        expect(Number.isFinite(parameters[field])).toBe(true);
      }
    }
  });

  test('dev is a coarser planet, not a cheaper run of the same one', () => {
    // The profiles table in docs/numbers.md: dev relaxes the global spacing and the domain area,
    // and keeps the sub-basin tier.
    expect(DEV_PARAMETERS.globalSamples).toBeLessThan(RELEASE_PARAMETERS.globalSamples);
    expect(DEV_PARAMETERS.globalSamplesPerDomain).toBeLessThan(RELEASE_PARAMETERS.globalSamplesPerDomain);
    expect(DEV_PARAMETERS.domainAreaKm2).toBeGreaterThan(RELEASE_PARAMETERS.domainAreaKm2);
    expect(DEV_PARAMETERS.domainSpacingMeters).toBeGreaterThan(RELEASE_PARAMETERS.domainSpacingMeters);
    expect(DEV_PARAMETERS.subBasinAreaKm2).toBe(RELEASE_PARAMETERS.subBasinAreaKm2);
    expect(DEV_PARAMETERS.subBasinSpacingMeters).toBe(RELEASE_PARAMETERS.subBasinSpacingMeters);
    expect(DEV_PARAMETERS.subBasinJobSamples).toBe(RELEASE_PARAMETERS.subBasinJobSamples);
    expect(parametersEqual(DEV_PARAMETERS, RELEASE_PARAMETERS)).toBe(false);
  });

  test('parametersEqual compares the name and every value', () => {
    expect(parametersEqual(RELEASE_PARAMETERS, {...RELEASE_PARAMETERS})).toBe(true);
    expect(parametersEqual(RELEASE_PARAMETERS, withParameter(RELEASE_PARAMETERS, 'patchQuads', 32))).toBe(false);
    expect(parametersEqual(RELEASE_PARAMETERS, {...RELEASE_PARAMETERS, name: 'dev'})).toBe(false);
  });
});

describe('the descriptor', () => {
  test('round-trips and re-encodes to the same bytes', () => {
    const descriptor = describePlanet(seed, 'dev');
    const bytes = encodeDescriptor(descriptor);
    const decoded = decodeDescriptor(bytes);
    expect(decoded.generatorVersion).toBe(GENERATOR_VERSION);
    expect([...decoded.seed]).toEqual([...seed]);
    expect(parametersEqual(decoded.parameters, DEV_PARAMETERS)).toBe(true);
    expect([...encodeDescriptor(decoded)]).toEqual([...bytes]);
  });

  test('carries the seed as bytes, so two spellings of one seed are one planet', () => {
    const precomposed = describePlanet(normalizeSeed('caf\u00e9'), 'release');
    const decomposed = describePlanet(normalizeSeed('cafe\u0301'), 'release');
    expect(planetId(precomposed)).toBe(planetId(decomposed));
  });

  test('refuses a descriptor it cannot encode', () => {
    expect(() => profileParameters('staging' as 'dev')).toThrow(/unknown profile/);
    const unknownProfile: PlanetDescriptor = {
      ...describePlanet(seed, 'dev'),
      parameters: {...DEV_PARAMETERS, name: 'staging' as 'dev'},
    };
    expect(() => encodeDescriptor(unknownProfile)).toThrow(EncodingError);
    expect(() => encodeDescriptor({...describePlanet(seed, 'dev'), generatorVersion: ''})).toThrow(EncodingError);
    expect(() => encodeDescriptor({...describePlanet(seed, 'dev'), seed: 'text' as unknown as Uint8Array})).toThrow(
      EncodingError,
    );
    const withNaN = {...describePlanet(seed, 'dev'), parameters: withParameter(DEV_PARAMETERS, 'patchQuads', Number.NaN)};
    expect(() => encodeDescriptor(withNaN)).toThrow(EncodingError);
    const withNegativeZero = {
      ...describePlanet(seed, 'dev'),
      parameters: withParameter(DEV_PARAMETERS, 'voxelMeters', -0),
    };
    expect(() => encodeDescriptor(withNegativeZero)).toThrow(EncodingError);
  });

  test('refuses bytes that are not a descriptor', () => {
    const bytes = encodeDescriptor(describePlanet(seed, 'release'));
    expect(() => decodeDescriptor(new Uint8Array(0))).toThrow(DecodingError);
    expect(() => decodeDescriptor(bytes.subarray(0, bytes.length - 1))).toThrow(DecodingError);
    const trailing = new Uint8Array(bytes.length + 1);
    trailing.set(bytes);
    expect(() => decodeDescriptor(trailing)).toThrow(DecodingError);

    const wrongTag = Uint8Array.from(bytes);
    wrongTag[0] = 0x41; // 'A' instead of the length of the tag's first character
    expect(() => decodeDescriptor(wrongTag)).toThrow(DecodingError);

    // The version follows the length-prefixed tag: four length bytes, then the tag's bytes.
    const tagLength = new TextEncoder().encode('planetary-geology/planet-descriptor').length;
    const wrongVersion = Uint8Array.from(bytes);
    new DataView(wrongVersion.buffer).setUint32(4 + tagLength, 2, true);
    expect(() => decodeDescriptor(wrongVersion)).toThrow(/descriptor version 2/);
  });

  test('reads an unknown profile name as an error rather than a planet', () => {
    const bytes = encodeDescriptor(describePlanet(seed, 'release'));
    const text = new TextDecoder().decode(bytes);
    const at = text.indexOf('release');
    expect(at).toBeGreaterThan(0);
    const tampered = Uint8Array.from(bytes);
    // The profile name is length-prefixed; "staging" is one byte longer than "release", so the
    // length is rewritten too. Both edits must be refused.
    tampered[at - 1] = 7;
    tampered.set(new TextEncoder().encode('staging'), at);
    expect(() => decodeDescriptor(tampered)).toThrow(DecodingError);
  });
});

describe('planetId', () => {
  test('is 64 lowercase hexadecimal digits', () => {
    expect(planetId(describePlanet(seed, 'release'))).toMatch(/^[0-9a-f]{64}$/);
  });

  test('is a function of the descriptor and nothing else', () => {
    const first = planetId(describePlanet(seed, 'release'));
    const second = planetId(describePlanet(normalizeSeed(DEV_SEED), 'release'));
    expect(second).toBe(first);
  });

  test('a dev world and a release world with the same seed are different planets', () => {
    expect(planetId(describePlanet(seed, 'dev'))).not.toBe(planetId(describePlanet(seed, 'release')));
  });

  test('changes with the seed, the generator version and every parameter', () => {
    const base = planetId(describePlanet(seed, 'release'));
    expect(planetId(describePlanet(normalizeSeed(`${DEV_SEED}-2`), 'release'))).not.toBe(base);

    const otherVersion: PlanetDescriptor = {...describePlanet(seed, 'release'), generatorVersion: '0.0.9'};
    expect(planetId(otherVersion)).not.toBe(base);

    for (const field of PARAMETER_FIELDS) {
      const altered: PlanetDescriptor = {
        ...describePlanet(seed, 'release'),
        parameters: withParameter(RELEASE_PARAMETERS, field, RELEASE_PARAMETERS[field] + 1),
      };
      expect(planetId(altered)).not.toBe(base);
    }
  });
});

describe('assertGeneratable', () => {
  test('accepts a planet this build describes', () => {
    expect(() => assertGeneratable(describePlanet(seed, 'release'))).not.toThrow();
    expect(() => assertGeneratable(describePlanet(seed, 'dev'))).not.toThrow();
  });

  test('refuses another generator version', () => {
    expect(() => assertGeneratable({...describePlanet(seed, 'dev'), generatorVersion: '0.0.9'})).toThrow(
      /generator version 0\.0\.9/,
    );
  });

  test('refuses parameters this bundle does not ship', () => {
    const altered: PlanetDescriptor = {
      ...describePlanet(seed, 'release'),
      parameters: withParameter(RELEASE_PARAMETERS, 'globalSamples', 250_000),
    };
    expect(() => assertGeneratable(altered)).toThrow(/not the release profile this bundle ships/);
  });
});
