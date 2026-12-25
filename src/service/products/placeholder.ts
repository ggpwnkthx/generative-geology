// The placeholder products the endpoints serve until sprint 06 generates real ones.
//
// BUILD_PLAN.md, "Data and API": the core knows nothing about worlds, users, edit ids or
// revisions — the service supplies the relevant edited state in the context and does the
// bookkeeping itself. This module is that consumer: it takes a product reference, the world's
// parameters and seed, and the edits the product reads, and produces the product.
//
// The content is deliberately simple, but three properties are real and are what the sprint's
// acceptance rests on:
//
//   - it is a pure function of (reference, seed, generator version, parameters, edits), so the
//     same key always gives the same bytes, on any worker, in any order;
//   - an edit that changes something the product reads changes its bytes. Voxels are carved by
//     the digs that reach them and filled by the fluid bodies that cover them, and an edit
//     signature folded into every value makes even an edit that touches nothing directly visible.
//     A product whose revision changed therefore has a different content hash, which is what makes
//     "a dig gives new keys only to the products that read the changed bricks" checkable;
//   - it uses only the operations the numeric policy allows, so it would pass the forbidden-
//     operation rule if it lived in src/core.
import {
  canonicalZero,
  cos,
  encodeProduct,
  randomUnit,
  sin,
  type BrickId,
  type BrickProduct,
  type PatchId,
  type PatchProduct,
  type Product,
  type ProfileParameters,
} from '@planet/core';
import type {ProductRef} from '@planet/protocol';
import {brickKey, bricksChangedByDig, bricksPerPatchEdge} from '../edits/dependencies.ts';
import type {ProductEdits} from '../edits/state.ts';

/** Feature kinds for indexed randomness. A code is assigned once and never reused. */
const FEATURE_PATCH_HEIGHT = 1;
const FEATURE_BRICK_DENSITY = 3;

const TWO_PI = Math.PI * 2;

/** How much an edit signature moves a surface sample, in the placeholder's scene units. */
const SIGNATURE_WEIGHT_PATCH = 0.001;

/** How much an edit signature moves a voxel density. */
const SIGNATURE_WEIGHT_BRICK = 0.000001;

/** How far a dug column lowers the surface above it. */
const DUG_DEPTH = 0.25;

/** Material codes. */
const MATERIAL_LOW = 0;
const MATERIAL_MID = 1;
const MATERIAL_HIGH = 2;
const MATERIAL_DUG = 3;
const MATERIAL_WET = 4;

/** Voxel material codes. */
const MATERIAL_VOID = 0;
const MATERIAL_ROCK = 1;

/** Fluid codes. */
const FLUID_NONE = 0;
const FLUID_WATER = 1;

/** What a product is generated from. */
export type PlaceholderRequest = {
  readonly ref: ProductRef;
  readonly seed: Uint8Array;
  readonly generatorVersion: string;
  readonly parameters: ProfileParameters;
  /** The edits this product reads, in application order. */
  readonly edits: ProductEdits;
};

/** A stable owner id for a patch: face, level and coordinates packed into one non-negative bigint. */
function patchOwnerId(id: PatchId): bigint {
  return (BigInt(id.face) << 56n) | (BigInt(id.level) << 48n) | (BigInt(id.x) << 24n) | BigInt(id.y);
}

/** A stable owner id for a brick. Signed coordinates are offset so the id stays non-negative. */
function brickOwnerId(id: BrickId): bigint {
  const offset = 2147483648n;
  return (
    (BigInt(id.level) << 96n) |
    ((BigInt(id.i) + offset) << 64n) |
    ((BigInt(id.j) + offset) << 32n) |
    (BigInt(id.k) + offset)
  );
}

/**
 * A number that changes whenever the edits a product reads change.
 *
 * Digs contribute their count; each fluid body contributes a term of its own, so two bodies
 * cannot trade levels without changing the signature.
 */
function editSignature(edits: ProductEdits): number {
  let signature = edits.digs.length;
  for (const fluid of edits.fluids) {
    let bodyHash = 0;
    for (let index = 0; index < fluid.body.length; index++) {
      bodyHash = (Math.imul(bodyHash, 31) + fluid.body.charCodeAt(index)) | 0;
    }
    signature += (bodyHash >>> 0) / 4294967296 + fluid.level;
  }
  return signature;
}

/** The bricks every dig in the list changes. */
function dugBricks(edits: ProductEdits, brickSizeMeters: number): Set<string> {
  const dug = new Set<string>();
  for (const operation of edits.digs) {
    for (const brick of bricksChangedByDig(operation, brickSizeMeters)) dug.add(brickKey(brick));
  }
  return dug;
}

/** The bricks every fluid body covers. */
function wetBricks(edits: ProductEdits): Set<string> {
  const wet = new Set<string>();
  for (const fluid of edits.fluids) {
    for (const brick of fluid.bricks) wet.add(brickKey(brick));
  }
  return wet;
}

/** The band a surface sample falls in, before any edit is applied. */
function band(value: number): number {
  if (value < -0.2) return MATERIAL_LOW;
  if (value < 0.2) return MATERIAL_MID;
  return MATERIAL_HIGH;
}

function generatePatch(request: PlaceholderRequest): PatchProduct {
  const {ref, seed, generatorVersion, parameters, edits} = request;
  if (ref.type !== 'patch') throw new Error('a patch product needs a patch reference');
  const {id} = ref;
  const quads = parameters.patchQuads;
  const samples = quads + 1;
  const owner = patchOwnerId(id);
  const edge = bricksPerPatchEdge(id.level);
  const brickSize = parameters.brickVoxels * parameters.voxelMeters;
  const signature = editSignature(edits);
  const dug = dugBricks(edits, brickSize);
  const wet = wetBricks(edits);

  const height = ref.channels.includes('height') ? new Float64Array(samples * samples) : null;
  const material = ref.channels.includes('material') ? new Uint8Array(samples * samples) : null;

  for (let row = 0; row < samples; row++) {
    for (let column = 0; column < samples; column++) {
      const index = row * samples + column;
      const u = column / quads;
      const v = row / quads;
      const wave = sin(u * TWO_PI) * cos(v * TWO_PI);
      const noise = randomUnit({
        seed,
        generatorVersion,
        featureKind: FEATURE_PATCH_HEIGHT,
        ownerId: owner,
        index,
      });
      const base = wave * 0.6 + noise * 0.05;

      // The brick column under this sample, on the surface layer.
      let offsetI = Math.floor(u * edge);
      if (offsetI > edge - 1) offsetI = edge - 1;
      let offsetJ = Math.floor(v * edge);
      if (offsetJ > edge - 1) offsetJ = edge - 1;
      const columnKey = brickKey({level: 0, i: id.x * edge + offsetI, j: id.y * edge + offsetJ, k: 0});
      const ownDug = dug.has(columnKey);
      const ownWet = wet.has(columnKey);

      if (height !== null) {
        height[index] = canonicalZero(base + SIGNATURE_WEIGHT_PATCH * signature - (ownDug ? DUG_DEPTH : 0));
      }
      if (material !== null) {
        material[index] = ownDug ? MATERIAL_DUG : ownWet ? MATERIAL_WET : band(base);
      }
    }
  }

  // The placeholder has no coarser neighbours to meet, so its edges are its own.
  const edgeHeights = (at: (i: number) => number): Float64Array =>
    Float64Array.from({length: samples}, (_unused, i) => height![at(i)]!);
  const coarserEdges =
    height === null || id.level === 0
      ? null
      : {
          e: edgeHeights(i => i * samples + quads),
          n: edgeHeights(i => quads * samples + i),
          w: edgeHeights(i => i * samples),
          s: edgeHeights(i => i),
        };
  return {type: 'patch', id, channels: ref.channels, quads, height, coarserEdges, material};
}

function generateBrick(request: PlaceholderRequest): BrickProduct {
  const {ref, seed, generatorVersion, parameters, edits} = request;
  if (ref.type !== 'brick') throw new Error('a brick product needs a brick reference');
  const {id} = ref;
  const edge = parameters.brickVoxels;
  const voxel = parameters.voxelMeters;
  const brickSize = edge * voxel;
  const voxels = edge * edge * edge;
  const owner = brickOwnerId(id);
  const signature = editSignature(edits);

  // The spheres the digs carve, and the highest fluid level that covers this brick.
  const spheres = edits.digs.map(operation => ({
    centreI: (operation.brick.i + 0.5) * brickSize,
    centreJ: (operation.brick.j + 0.5) * brickSize,
    centreK: (operation.brick.k + 0.5) * brickSize,
    radiusSquared: (operation.reach * brickSize) * (operation.reach * brickSize),
  }));
  const key = brickKey(id);
  let level: number | null = null;
  for (const fluid of edits.fluids) {
    if (!fluid.bricks.some(brick => brickKey(brick) === key)) continue;
    if (level === null || fluid.level > level) level = fluid.level;
  }

  const density = ref.channels.includes('density') ? new Float64Array(voxels) : null;
  const material = ref.channels.includes('material') ? new Uint8Array(voxels) : null;
  const fluid = ref.channels.includes('fluid') ? new Uint8Array(voxels) : null;

  for (let z = 0; z < edge; z++) {
    for (let y = 0; y < edge; y++) {
      for (let x = 0; x < edge; x++) {
        const index = (z * edge + y) * edge + x;
        const positionI = id.i * brickSize + (x + 0.5) * voxel;
        const positionJ = id.j * brickSize + (y + 0.5) * voxel;
        const positionK = id.k * brickSize + (z + 0.5) * voxel;

        let carved = false;
        for (const sphere of spheres) {
          const di = positionI - sphere.centreI;
          const dj = positionJ - sphere.centreJ;
          const dk = positionK - sphere.centreK;
          if (di * di + dj * dj + dk * dk <= sphere.radiusSquared) {
            carved = true;
            break;
          }
        }

        if (density !== null) {
          const base = carved
            ? 0
            : 0.9 +
              0.1 *
                randomUnit({
                  seed,
                  generatorVersion,
                  featureKind: FEATURE_BRICK_DENSITY,
                  ownerId: owner,
                  index,
                });
          density[index] = canonicalZero(base + SIGNATURE_WEIGHT_BRICK * signature);
        }
        if (material !== null) material[index] = carved ? MATERIAL_VOID : MATERIAL_ROCK;
        if (fluid !== null) {
          // The placeholder lattice's k axis is vertical, with k = 0 at the surface layer.
          fluid[index] = level !== null && positionK <= level ? FLUID_WATER : FLUID_NONE;
        }
      }
    }
  }

  return {type: 'brick', id, channels: ref.channels, edge, density, material, fluid};
}

/** The placeholder product for a request. */
export function generatePlaceholderProduct(request: PlaceholderRequest): Product {
  return request.ref.type === 'patch' ? generatePatch(request) : generateBrick(request);
}

/** The canonical bytes of a placeholder product. */
export function placeholderProductBytes(request: PlaceholderRequest): Uint8Array {
  return encodeProduct(generatePlaceholderProduct(request));
}
