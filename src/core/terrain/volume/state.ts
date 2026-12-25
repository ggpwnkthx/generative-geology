// The edited state a caller hands to the core.
//
// The core knows no world, user, edit or revision. It is told which digs were made and which fluid
// bodies they left, and answers what the ground is like with them. Names of bodies are the caller's.
import type {BrickId} from '../../encoding/products.ts';
import type {Vec3} from '../../partition/geometry.ts';
import type {ProfileParameters} from '../../parameters.ts';
import {brickIdToString} from '../../partition/ids.ts';
import type {FluidName} from '../materials.ts';
import type {SurfaceContext} from '../surface/context.ts';
import type {NaturalBrick} from './natural.ts';
import {digBricks} from './digs.ts';

/** Takes away the rock inside a sphere. The centre is a planet-fixed position in metres. */
export type DigOperation = {readonly kind: 'dig'; readonly centre: Vec3; readonly radiusMeters: number};

/** Every operation the core can apply. */
export type VolumeOperation = DigOperation;

/**
 * Connected open space, natural and dug, that holds fluid at one level, or held some before it
 * drained away. While a body has a cavity, its level counts there and the natural fill does not.
 */
export type FluidBody = {
  readonly id: string;
  readonly fluid: Exclude<FluidName, 'none'>;
  /** The fluid stands at and below this elevation, in metres. */
  readonly levelMeters: number;
  /** How much a body holds that is cut off from the water table; null when the table holds the level. */
  readonly volumeM3: number | null;
  /** The IDs of its cavity networks, ascending. */
  readonly networks: readonly string[];
  /** Its digs, as ascending positions in `VolumeEdits.digs`. */
  readonly digs: readonly number[];
};

export type VolumeEdits = {
  /** In the order they were applied. */
  readonly digs: readonly DigOperation[];
  /** No two share a network or a dig. */
  readonly bodies: readonly FluidBody[];
};

export const NO_EDITS: VolumeEdits = {digs: [], bodies: []};

/**
 * Where a caller keeps natural bricks, by the text form of their ID. No edit changes one, so worlds
 * on one planet can share them. A `Map` will do; `get` may forget anything.
 */
export type NaturalBrickStore = {
  readonly get: (id: string) => NaturalBrick | undefined;
  readonly set: (id: string, brick: NaturalBrick) => unknown;
};

/**
 * What a volume query needs. Edits that do not reach a product change none of its bytes, so a caller
 * may pass more than it reads, up to everything there is.
 */
export type VolumeContext = SurfaceContext & {readonly naturalBricks?: NaturalBrickStore};

/**
 * The edits that matter to some bricks: the digs that change any of them, and every body that has a
 * network or one of those digs. Positions of digs are adjusted. For sending a worker only what a
 * product reads; `applyEdit` needs all of them.
 */
export function editsForBricks(edits: VolumeEdits, bricks: readonly BrickId[], parameters: ProfileParameters): VolumeEdits {
  const wanted = new Set(bricks.map(brickIdToString));
  const position = new Map<number, number>();
  const digs = edits.digs.filter((dig, i) => {
    if (!digBricks(dig, parameters).some(id => wanted.has(brickIdToString(id)))) return false;
    position.set(i, position.size);
    return true;
  });
  const bodies = edits.bodies.flatMap(body => {
    const kept = body.digs.flatMap(i => position.get(i) ?? []);
    return kept.length > 0 || body.networks.length > 0 ? [{...body, digs: kept}] : [];
  });
  return {digs, bodies};
}
