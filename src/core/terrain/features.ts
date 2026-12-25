// The feature kinds of indexed randomness that generation uses.
//
// A code is assigned once and never reused for another feature, so that a new feature cannot
// inherit an old one's values. Codes 1 to 3 belong to the service's placeholder products.
export const FEATURE_KINDS = {
  /** Detail noise inside drainage domains; the octave is the quadtree level it is resolved at. */
  detailNoise: 16,
  /** Directional noise outside every domain; octaves as for `detailNoise`. */
  openNoise: 17,
  /** The displacement that gives domain divides a natural outline; one octave per component. */
  divideWarp: 18,
  /** Bends of a river's course between two hand-placed nodes. */
  riverBends: 19,
  /** Offsets of stream nodes from the centres of their cells. */
  streamOffset: 20,
} as const;
