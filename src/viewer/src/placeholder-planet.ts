import {normalizeSeed} from '@planet/core';

/** What the viewer draws before any generated product exists. */
export type PlaceholderPlanet = {
  /** The seed text the description was derived from. */
  seed: string;
  /** Length of the normalized seed in bytes. */
  seedBytes: number;
  /** Sphere radius in scene units. */
  radius: number;
  /** Icosahedron subdivision level. */
  detail: number;
  /** Colour as 0xRRGGBB. */
  color: number;
  /** Radians per second about the polar axis. */
  rotationSpeed: number;
};

/**
 * Describes the placeholder planet for a seed. Pure, so it can be tested without a GPU: the same
 * seed always gives the same planet. The real planet replaces this in sprint 06.
 */
export function describePlaceholderPlanet(seed: string): PlaceholderPlanet {
  const bytes = normalizeSeed(seed);

  // FNV-1a over the normalized seed bytes, widened into three colour channels. The colour has to
  // be stable for a seed and visibly different between seeds, nothing more.
  let hash = 0x811c9dc5 | 0;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  const bits = hash >>> 0;
  const red = 0x60 + (bits & 0x3f);
  const green = 0x60 + ((bits >>> 8) & 0x3f);
  const blue = 0x60 + ((bits >>> 16) & 0x3f);

  return {
    seed,
    seedBytes: bytes.length,
    radius: 1,
    detail: 12,
    color: (red << 16) | (green << 8) | blue,
    rotationSpeed: 0.08,
  };
}
