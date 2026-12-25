// The volume as the planet formed it, before any digging.
import {applyDeposits, depositedRock} from '../../deposits/evaluate.ts';
import type {PlacedDeposit} from '../../deposits/place.ts';
import {DENSITY_STEPS, densityCode, isSolidCode} from '../density.ts';
import {fluidCode, materialCode, rockAt} from '../materials.ts';
import type {SurfaceContext} from '../surface/context.ts';
import {isCovered} from '../surface/evaluate.ts';
import {openWaterLevel, type GroundProbe} from './ground.ts';

/** What kind of place a voxel is. Codes from `SPACE_CAVITY` on count into `planet.deposits`. */
export const SPACE_ROCK = 0;
/** Above the ground: air, or the open water of a sea or river. */
export const SPACE_SKY = 1;
export const SPACE_DUG = 2;
export const SPACE_CAVITY = 3;

/** One place of the volume. A function that fills it in serves many places with one object. */
export type VolumePlace = {
  /** A density code; see density.ts. */
  density: number;
  /** A material code, 0 wherever the density is not solid. */
  material: number;
  /** A fluid code, 0 in rock. */
  fluid: number;
  space: number;
  /** The code of the fluid in the pores of a deposit, or -1 outside every such deposit. */
  pore: number;
};

export function volumePlace(): VolumePlace {
  return {density: 0, material: 0, fluid: 0, space: SPACE_SKY, pore: -1};
}

/** The voxels of one natural brick, x fastest and then y. Plain data: it can be stored or sent. */
export type NaturalBrick = {
  readonly density: Uint8Array;
  readonly material: Uint8Array;
  readonly fluid: Uint8Array;
  readonly space: Uint16Array;
};

export type NaturalVolume = (
  px: number,
  py: number,
  pz: number,
  /** The distance to the planet's centre. */
  distance: number,
  into: VolumePlace,
) => void;

/** The natural volume, for places that `probe` and `near` cover. */
export function naturalVolume(context: SurfaceContext, probe: GroundProbe, near: readonly PlacedDeposit[]): NaturalVolume {
  const {planet} = context;
  const {radius} = planet;
  const {voxelMeters} = planet.parameters;
  const water = fluidCode('water');
  const sediment = materialCode('sediment');
  const rock = depositedRock();
  const spaces = new Map(planet.deposits.map((placed, i) => [placed, SPACE_CAVITY + i]));

  return (px, py, pz, distance, into) => {
    const elevation = distance - radius;
    const scale = radius / distance;
    const x = px * scale;
    const y = py * scale;
    const z = pz * scale;
    const ground = probe.at(px, py, pz, x, y, z, elevation);
    const depth = ground === 'below' ? Infinity : ground === 'above' ? -Infinity : ground.height - elevation;
    const density = depth === Infinity ? DENSITY_STEPS : densityCode(depth, voxelMeters);
    const solid = isSolidCode(density);

    let material = 0;
    // The sediment under water is one density band thick.
    const covered = solid && density < DENSITY_STEPS && typeof ground !== 'string' && isCovered(planet, ground);
    if (solid) {
      material = covered ? sediment : rockAt(planet, x, y, z, elevation);
    }
    into.pore = -1;
    if (near.length === 0) {
      into.density = density;
      into.material = material;
    } else {
      applyDeposits(near, material, x, y, z, elevation, voxelMeters, rock);
      into.density = density < rock.density ? density : rock.density;
      into.material = !isSolidCode(into.density) ? 0 : covered ? sediment : rock.material;
      if (solid && rock.cavity !== null) {
        into.space = spaces.get(rock.cavity)!;
        into.fluid = rock.fluid;
        return;
      }
      into.pore = rock.pore;
    }
    into.space = solid ? SPACE_ROCK : SPACE_SKY;
    into.fluid = !solid && elevation <= openWaterLevel(context, ground) ? water : 0;
  };
}
