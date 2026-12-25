// What a fetched patch looks like on screen.
//
// The viewer generates nothing: a product arrives as canonical bytes, the client verifies them, and
// this module turns the decoded product into the vertices and colours a mesh is drawn from. It is
// pure — no renderer, no DOM — so the geometry a product produces can be checked without a GPU.
//
// The placement is a flat sheet, for looking at a face's relief straight on: a patch at level L is
// 1/2^L of the plane, and the four by four block of level 2 patches covers it exactly. Where a patch
// lies on the planet is the partition's to say; see globe.ts.
import type {PatchId, PatchProduct} from '@planet/core';

/** Where a tile sits and how big it is, in scene units. */
export type TilePlacement = {
  /** The centre of the tile's footprint. */
  readonly center: readonly [number, number, number];
  /** The side of the tile's footprint. */
  readonly size: number;
};

/** How much a metre of height moves the surface, in scene units: 10 km, the deepest sea, is 0.15. */
export const HEIGHT_SCALE = 0.15 / 10_000;

/** The side of a patch at a level: the plane is one unit across, and a level halves the side. */
export function tileSize(level: number): number {
  return 1 / (1 << level);
}

/** The placement of a patch on the sheet. */
export function tilePlacement(id: PatchId): TilePlacement {
  const size = tileSize(id.level);
  return {
    center: [(id.x + 0.5) * size - 0.5, (id.y + 0.5) * size - 0.5, 0],
    size,
  };
}

/** The geometry of one tile, ready to be turned into a mesh. */
export type TileGeometry = {
  /** Three floats per vertex, row by row. */
  readonly positions: Float32Array;
  /** Three floats per vertex, in [0, 1]. */
  readonly colors: Float32Array;
  /** Two triangles per quad. */
  readonly indices: Uint32Array;
  /** The conservative bounds of everything drawn. */
  readonly bounds: {readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number]};
};

/** The colour of each material code, in the order of the core's `MATERIAL_NAMES`. */
const MATERIAL_COLORS: readonly (readonly [number, number, number])[] = [
  [0.78, 0.24, 0.2], // void: an opening in the ground
  [0.62, 0.55, 0.38], // sediment
  [0.7, 0.46, 0.28], // sandstone
  [0.6, 0.62, 0.58], // limestone
  [0.32, 0.34, 0.38], // shale
  [0.62, 0.48, 0.46], // granite
  [0.24, 0.3, 0.3], // basalt
  [0.82, 0.66, 0.2], // ore
  [0.86, 0.86, 0.8], // calcite
];

/** The colour of a sample: its material code, or a grey ramp from its height when it has none. */
function sampleColor(material: number | undefined, height: number): readonly [number, number, number] {
  if (material !== undefined) {
    return MATERIAL_COLORS[material] ?? MATERIAL_COLORS[1]!;
  }
  const shade = Math.min(1, Math.max(0, 0.5 + height / 20_000));
  return [shade, shade, shade];
}

/**
 * The geometry of a patch product at a placement.
 *
 * The product must carry the height channel; a patch without heights has no surface to draw.
 */
export function tileGeometry(product: PatchProduct, placement: TilePlacement): TileGeometry {
  if (product.height === null) throw new Error('a tile needs the height channel');
  const {height, material} = product;
  const samples = product.quads + 1;
  const vertices = samples * samples;
  if (height.length !== vertices) throw new Error(`height has ${height.length} samples, expected ${vertices}`);

  const positions = new Float32Array(vertices * 3);
  const colors = new Float32Array(vertices * 3);
  const [centerX, centerY, centerZ] = placement.center;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let row = 0; row < samples; row++) {
    for (let column = 0; column < samples; column++) {
      const index = row * samples + column;
      positions[index * 3] = centerX + (column / product.quads - 0.5) * placement.size;
      positions[index * 3 + 1] = centerY + (row / product.quads - 0.5) * placement.size;
      positions[index * 3 + 2] = centerZ + height[index]! * HEIGHT_SCALE;
      const [red, green, blue] = sampleColor(material === null ? undefined : material[index], height[index]!);
      colors[index * 3] = red;
      colors[index * 3 + 1] = green;
      colors[index * 3 + 2] = blue;
      // The bounds are taken from what was stored, not from what was computed: a mesh is drawn
      // from the float32 array, and a bound must contain the value that is actually drawn.
      const x = positions[index * 3]!;
      const y = positions[index * 3 + 1]!;
      const z = positions[index * 3 + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  // Two triangles per quad, wound counter-clockwise as seen from +z — the side the surface faces,
  // which is where the camera is. The other winding faces away, and a renderer that culls back
  // faces then draws only the facets that happen to tilt towards the viewer.
  const quads = product.quads * product.quads;
  const indices = new Uint32Array(quads * 6);
  let at = 0;
  for (let row = 0; row < product.quads; row++) {
    for (let column = 0; column < product.quads; column++) {
      const top = row * samples + column;
      const bottom = top + samples;
      indices[at++] = top;
      indices[at++] = top + 1;
      indices[at++] = bottom;
      indices[at++] = top + 1;
      indices[at++] = bottom + 1;
      indices[at++] = bottom;
    }
  }

  return {positions, colors, indices, bounds: {min: [minX, minY, minZ], max: [maxX, maxY, maxZ]}};
}
