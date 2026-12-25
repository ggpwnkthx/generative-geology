// The products of the hand-written slice whose hashes every runtime must agree on, one by one.
//
// rows.ts reports them to CI as one hash for each group. Which product differs, and not only in
// which group, is what `harness.ts --slice` prints and slice-hashes.test.ts compares here.
//
// Like rows.ts this touches no platform API, because the browser leg runs it too.
import {
  BRICK_CHANNELS,
  CanonicalWriter,
  PATCH_CHANNELS,
  brickAt,
  brickIdToString,
  cellAt,
  contentHash,
  hashProduct,
  patchIdToString,
  requestBrick,
  requestFeatures,
  requestPatch,
  type BrickId,
  type PatchId,
  type VolumeContext,
} from '../../src/core/index.ts';
import {at, dig, tunnelDigs, volumeContext} from '../fixtures/slice/digging.ts';
import {place} from '../fixtures/slice/places.ts';

/** The groups, each a row of the harness, in the order they are reported. */
export const SLICE_ROWS = ['slice-patches', 'slice-features', 'slice-bricks', 'slice-dug', 'slice-water'] as const;
export type SliceRow = (typeof SLICE_ROWS)[number];

export type SliceHash = {readonly row: SliceRow; readonly name: string; readonly hash: string};

/**
 * Generates them. Everything the surface and the volume are computed from goes into these, so an
 * engine that rounds one step differently cannot give the same hashes.
 *
 * Most lie at the caves, so that few sub-basins have to be refined.
 */
export function sliceHashes(): SliceHash[] {
  const context = volumeContext();
  const {planet} = context;
  const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = planet.parameters;
  const hashes: SliceHash[] = [];
  const patch = (row: SliceRow, id: PatchId, using: VolumeContext): void => {
    hashes.push({row, name: patchIdToString(id), hash: hashProduct(requestPatch(id, PATCH_CHANNELS, using))});
  };
  const brick = (row: SliceRow, id: BrickId, using: VolumeContext): void => {
    hashes.push({row, name: brickIdToString(id), hash: hashProduct(requestBrick(id, BRICK_CHANNELS, using))});
  };

  const caves = place(0.86, 45.0005);
  // Both sides of each cut-off, whatever the profile has them at. A finer patch also carries its edges
  // as the coarser side draws them.
  const levels = [3, domainCutOffLevel - 1, domainCutOffLevel, subBasinCutOffLevel - 1, subBasinCutOffLevel, 13, finestPatchLevel];
  for (const level of new Set(levels)) patch('slice-patches', cellAt(caves, level), context);
  // The seaward edge of the coastal domain, and the shore.
  patch('slice-patches', cellAt(place(-1.35, 45.02), domainCutOffLevel), context);
  patch('slice-patches', cellAt(place(-0.45, 45.02), 13), context);

  // The two cavities, half of the split vein, and the fault.
  for (const [latitude, longitude] of [[0.8602, 45.0017], [2.62, 45.5], [0.7, 44.15]] as const) {
    const id = cellAt(place(latitude, longitude), 12);
    hashes.push({row: 'slice-features', name: patchIdToString(id), hash: hashProduct(requestFeatures(id, planet))});
  }

  const bricks = [
    at(0.86, 45.00045, 231), // the mouth of the cave, at the ground
    at(0.8602518, 45.0016639, 207), // the shaft, where the water will stand
    at(0.8602248, 45.0017988, 196.5), // the flooded cavity
  ].map(point => brickAt(point, planet.parameters));
  for (const id of bricks) brick('slice-bricks', id, context);
  brick('slice-bricks', brickAt(at(2.62, 45.5, 320), planet.parameters), context); // ore

  // The portal of the edge tunnel, which opens the ground, and the shaft that joins the cavities.
  const portal = tunnelDigs('Edge tunnel').slice(0, 3);
  const {edits, results} = dig(context, [...portal, ...tunnelDigs('Joining shaft')]);
  const dug = {...context, edits};
  const opened = new Map(results.flatMap(({patches}) => patches.map(id => [patchIdToString(id), id] as const)));
  for (const name of [...opened.keys()].sort()) patch('slice-dug', opened.get(name)!, dug);
  for (const id of [...bricks, brickAt(portal[1]!.centre, planet.parameters)]) brick('slice-dug', id, dug);

  // Where the water came to rest after each dig, and how much each dig said it changed.
  const water = new CanonicalWriter();
  for (const result of results) {
    water.u32(result.bricks.length).u32(result.fluidBricks.length).u32(result.patches.length);
    water.f64(result.body?.levelMeters ?? Infinity);
  }
  hashes.push({row: 'slice-water', name: `${edits.bodies.length} fluid body`, hash: contentHash(water.finish())});
  return hashes;
}
