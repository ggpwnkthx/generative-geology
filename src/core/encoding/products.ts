// The canonical encoding of a product.
//
// A product is a typed, identified bundle of channels. Its bytes are the only thing a hash is
// taken over, so the layout here is part of the contract: the field order is fixed per product
// type, every multi-byte field is little-endian, and a double is written only when it is neither
// NaN nor negative zero (see bytes.ts). The identity travels with the payload, so the receiver can
// check that the bytes it got are the product it asked for rather than trusting the request.
//
// The product types and their channels are a closed set. A new type or channel is a new encoding
// version, never a silent extension: the decoder refuses a mask bit it does not know, so an old
// runtime cannot accept bytes it would misinterpret.
//
// The identity fields are encoded, not interpreted. Which faces, levels and coordinates exist,
// and which patch owns a shared edge, is the partition contract of sprint 04; this module fixes
// only the field order and the widths.
import {CanonicalReader, CanonicalWriter, DecodingError, EncodingError} from './bytes.ts';
import {readFeatures, writeFeatures, type Feature} from './features.ts';
import {contentHash} from './hash.ts';

/**
 * The version of the byte layout below. A change to any field order or width bumps it.
 *
 * Version 2 added feature sets, and the edges of a patch as its coarser neighbours draw them.
 */
export const ENCODING_VERSION = 2;

/** The first byte of every encoded product, so a decoder can tell a product from other bytes. */
const MAGIC = 0x50;

/** The product types this encoding defines. */
export const PRODUCT_TYPES = ['patch', 'brick', 'features'] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

const TYPE_CODES: Record<ProductType, number> = {patch: 1, brick: 2, features: 3};

/** A surface patch: a quadtree cell on one of the six faces. */
export type PatchId = {
  readonly face: number;
  readonly level: number;
  readonly x: number;
  readonly y: number;
};

/** An underground brick: a cell of the planet-fixed Cartesian lattice. */
export type BrickId = {
  /** Reserved and fixed at 0 in the prototype; a hierarchy later is a new generator version. */
  readonly level: number;
  readonly i: number;
  readonly j: number;
  readonly k: number;
};

/** Every channel this encoding defines, in canonical order. */
export const CHANNELS = ['height', 'material', 'density', 'fluid', 'features'] as const;
export type Channel = (typeof CHANNELS)[number];

/** One bit per channel; the mask fixes which payloads follow, in ascending bit order. */
const CHANNEL_BITS: Record<Channel, number> = {height: 1, material: 2, density: 4, fluid: 8, features: 16};

/** The channels a patch can carry, in canonical order. */
export const PATCH_CHANNELS: readonly Channel[] = ['height', 'material'];

/**
 * The channels a brick can carry, in canonical order.
 *
 * `fluid` is what makes a change to a fluid level visible in a product: an edit that moves a
 * body's resting level changes the voxels that hold fluid, and a product whose bytes did not
 * change would not deserve a new key.
 */
export const BRICK_CHANNELS: readonly Channel[] = ['material', 'density', 'fluid'];

/** The one channel a feature set carries: every feature, of every type and age. */
export const FEATURE_CHANNELS: readonly Channel[] = ['features'];

/** The edges of a patch, in the order they are encoded. The order is `EdgeDirection`'s. */
export const PATCH_EDGES = ['e', 'n', 'w', 's'] as const;

/**
 * The heights along each edge as the neighbour one level coarser draws them, one per sample of the
 * edge, x or y ascending. A client that draws the coarser neighbour puts these in place of the
 * patch's own edge, and the two meet without a gap.
 */
export type CoarserEdges = {readonly [E in (typeof PATCH_EDGES)[number]]: Float64Array};

/** A surface patch: a grid of samples, one more per side than it has quads. */
export type PatchProduct = {
  readonly type: 'patch';
  readonly id: PatchId;
  /** The requested channels, in canonical order. */
  readonly channels: readonly Channel[];
  /** Quads per side; the samples per side are one more. */
  readonly quads: number;
  /** Samples per side squared, row by row; null when the channel was not requested. */
  readonly height: Float64Array | null;
  /** Present exactly when `height` is and the level is above 0, where there is a coarser one. */
  readonly coarserEdges: CoarserEdges | null;
  /** One material code per sample; null when the channel was not requested. */
  readonly material: Uint8Array | null;
};

/** An underground brick: a cube of voxels. */
export type BrickProduct = {
  readonly type: 'brick';
  readonly id: BrickId;
  readonly channels: readonly Channel[];
  /** Voxels per side. */
  readonly edge: number;
  /** Voxels cubed, in x-then-y-then-z order; null when the channel was not requested. */
  readonly density: Float64Array | null;
  /** One material code per voxel; null when the channel was not requested. */
  readonly material: Uint8Array | null;
  /** One fluid code per voxel; null when the channel was not requested. */
  readonly fluid: Uint8Array | null;
};

/**
 * The features that reach under or into a surface cell, whatever their depth, type and age. It
 * describes the planet as it formed, so no edit changes it.
 */
export type FeatureSetProduct = {
  readonly type: 'features';
  readonly id: PatchId;
  readonly channels: readonly Channel[];
  /** In order of age, then of ID. */
  readonly features: readonly Feature[];
};

export type Product = PatchProduct | BrickProduct | FeatureSetProduct;

/**
 * Decoder safety bounds. They are far above any profile in the numbers table (64 quads and 32
 * voxels per side) and exist so a hostile or corrupt length cannot make a decoder allocate an
 * arbitrary amount of memory. The service validates a product's shape against the world's profile
 * anyway; this only keeps the decoder honest about what it will read.
 */
const MAX_PATCH_QUADS = 1024;
const MAX_BRICK_EDGE = 128;

/** The channels a product type can carry, in canonical order. */
export function channelsOfType(type: ProductType): readonly Channel[] {
  return type === 'patch' ? PATCH_CHANNELS : type === 'brick' ? BRICK_CHANNELS : FEATURE_CHANNELS;
}

/** The mask bit of a channel. */
export function channelBit(channel: Channel): number {
  const bit = CHANNEL_BITS[channel];
  if (bit === undefined) throw new EncodingError(`unknown channel "${String(channel)}"`);
  return bit;
}

/** True when the text names a channel this encoding defines. */
export function isChannel(text: string): text is Channel {
  return (CHANNELS as readonly string[]).includes(text);
}

/** True when the text names a product type this encoding defines. */
export function isProductType(text: string): text is ProductType {
  return (PRODUCT_TYPES as readonly string[]).includes(text);
}

/** The canonical order of a channel list: ascending channel bit, duplicates removed by the mask. */
function canonicalChannels(channels: readonly Channel[], allowed: readonly Channel[]): Channel[] {
  let mask = 0;
  for (const channel of channels) {
    const bit = channelBit(channel);
    if (!allowed.includes(channel)) {
      throw new EncodingError(`channel "${channel}" does not exist on this product type`);
    }
    if ((mask & bit) !== 0) throw new EncodingError(`channel "${channel}" is listed twice`);
    mask |= bit;
  }
  if (mask === 0) throw new EncodingError('a product must carry at least one channel');
  return CHANNELS.filter(channel => (mask & CHANNEL_BITS[channel]) !== 0 && allowed.includes(channel));
}

/** The mask of a canonical channel list. */
function maskOf(channels: readonly Channel[]): number {
  let mask = 0;
  for (const channel of channels) mask |= channelBit(channel);
  return mask;
}

function expectedLength(product: PatchProduct | BrickProduct): number {
  return product.type === 'patch' ? (product.quads + 1) * (product.quads + 1) : product.edge * product.edge * product.edge;
}

function checkShape(product: PatchProduct | BrickProduct): void {
  if (product.type === 'patch') {
    if (!Number.isInteger(product.quads) || product.quads < 1 || product.quads > MAX_PATCH_QUADS) {
      throw new EncodingError(`patch quads must be an integer in [1, ${MAX_PATCH_QUADS}], got ${product.quads}`);
    }
  } else if (!Number.isInteger(product.edge) || product.edge < 1 || product.edge > MAX_BRICK_EDGE) {
    throw new EncodingError(`brick edge must be an integer in [1, ${MAX_BRICK_EDGE}], got ${product.edge}`);
  }
}

function checkArrays(product: PatchProduct | BrickProduct, channels: readonly Channel[]): void {
  const length = expectedLength(product);
  const has = (channel: Channel): boolean => channels.includes(channel);
  if (product.type === 'patch') {
    const {height, material} = product;
    if (has('height') !== (height !== null)) {
      throw new EncodingError('patch height must be present exactly when the channel is requested');
    }
    if (height !== null && height.length !== length) {
      throw new EncodingError(`patch height has ${height.length} samples, expected ${length}`);
    }
    const {coarserEdges} = product;
    if ((has('height') && product.id.level > 0) !== (coarserEdges !== null)) {
      throw new EncodingError('patch coarser edges must be present exactly with the height of a level above 0');
    }
    for (const edge of PATCH_EDGES) {
      if (coarserEdges !== null && coarserEdges[edge].length !== product.quads + 1) {
        throw new EncodingError(`patch coarser edge ${edge} has ${coarserEdges[edge].length} samples, expected ${product.quads + 1}`);
      }
    }
    if (has('material') !== (material !== null)) {
      throw new EncodingError('patch material must be present exactly when the channel is requested');
    }
    if (material !== null && material.length !== length) {
      throw new EncodingError(`patch material has ${material.length} samples, expected ${length}`);
    }
    return;
  }
  const {density, material, fluid} = product;
  if (has('density') !== (density !== null)) {
    throw new EncodingError('brick density must be present exactly when the channel is requested');
  }
  if (density !== null && density.length !== length) {
    throw new EncodingError(`brick density has ${density.length} voxels, expected ${length}`);
  }
  if (has('material') !== (material !== null)) {
    throw new EncodingError('brick material must be present exactly when the channel is requested');
  }
  if (material !== null && material.length !== length) {
    throw new EncodingError(`brick material has ${material.length} voxels, expected ${length}`);
  }
  if (has('fluid') !== (fluid !== null)) {
    throw new EncodingError('brick fluid must be present exactly when the channel is requested');
  }
  if (fluid !== null && fluid.length !== length) {
    throw new EncodingError(`brick fluid has ${fluid.length} voxels, expected ${length}`);
  }
}

/**
 * The canonical bytes of a product.
 *
 * The channel list is written in canonical order whatever order the caller holds it in, so two
 * products with the same values always give the same bytes.
 *
 * @throws {EncodingError} for an unknown type or channel, a shape outside the decoder bounds, an
 * array that does not match its channel, NaN, or negative zero.
 */
export function encodeProduct(product: Product): Uint8Array {
  if (!isProductType(product.type)) {
    throw new EncodingError(`unknown product type "${String(product.type)}"`);
  }
  const allowed = channelsOfType(product.type);
  const channels = canonicalChannels(product.channels, allowed);
  if (product.type !== 'features') {
    checkShape(product);
    checkArrays(product, channels);
  }

  const writer = new CanonicalWriter();
  writer.u8(MAGIC);
  writer.u8(TYPE_CODES[product.type]);
  writer.u32(ENCODING_VERSION);
  if (product.type !== 'brick') {
    writer.u32(product.id.face).u32(product.id.level).u32(product.id.x).u32(product.id.y);
    if (product.type === 'patch') writer.u32(product.quads);
  } else {
    writer.u32(product.id.level).i32(product.id.i).i32(product.id.j).i32(product.id.k);
    writer.u32(product.edge);
  }
  writer.u32(maskOf(channels));

  if (product.type === 'features') {
    writeFeatures(writer, product.features);
    return writer.finish();
  }
  for (const channel of channels) {
    if (channel === 'height') {
      const {height, coarserEdges} = product as PatchProduct;
      for (let index = 0; index < height!.length; index++) writer.f64(height![index]!);
      if (coarserEdges !== null) {
        for (const edge of PATCH_EDGES) {
          const values = coarserEdges[edge];
          for (let index = 0; index < values.length; index++) writer.f64(values[index]!);
        }
      }
    } else if (channel === 'density') {
      const values = (product as BrickProduct).density!;
      for (let index = 0; index < values.length; index++) writer.f64(values[index]!);
    } else if (channel === 'fluid') {
      const values = (product as BrickProduct).fluid!;
      for (let index = 0; index < values.length; index++) writer.u8(values[index]!);
    } else {
      const values = product.material!;
      for (let index = 0; index < values.length; index++) writer.u8(values[index]!);
    }
  }
  return writer.finish();
}

/**
 * Decodes canonical product bytes.
 *
 * @throws {DecodingError} for bytes that are not a product, a version this build does not know, a
 * channel this build does not define, a shape outside the decoder bounds, NaN, negative zero,
 * trailing bytes or a truncated field.
 */
export function decodeProduct(bytes: Uint8Array): Product {
  const reader = new CanonicalReader(bytes);
  const magic = reader.u8();
  if (magic !== MAGIC) {
    throw new DecodingError(`not a product: first byte is 0x${magic.toString(16)}, expected 0x${MAGIC.toString(16)}`);
  }
  const typeCode = reader.u8();
  const type = PRODUCT_TYPES.find(candidate => TYPE_CODES[candidate] === typeCode);
  if (type === undefined) {
    throw new DecodingError(`unknown product type code ${typeCode}`);
  }
  const version = reader.u32();
  if (version !== ENCODING_VERSION) {
    throw new DecodingError(`encoding version ${version} is not the version ${ENCODING_VERSION} this build writes`);
  }

  const allowed = channelsOfType(type);
  const allowedMask = maskOf(allowed);
  if (type !== 'brick') {
    const id: PatchId = {face: reader.u32(), level: reader.u32(), x: reader.u32(), y: reader.u32()};
    if (type === 'features') {
      const channels = readMask(reader, allowedMask, allowed);
      const features = readFeatures(reader);
      reader.end();
      return {type, id, channels, features};
    }
    const quads = reader.u32();
    if (quads < 1 || quads > MAX_PATCH_QUADS) {
      throw new DecodingError(`patch quads ${quads} is outside [1, ${MAX_PATCH_QUADS}]`);
    }
    const channels = readMask(reader, allowedMask, allowed);
    const length = (quads + 1) * (quads + 1);
    let height: Float64Array | null = null;
    let coarserEdges: CoarserEdges | null = null;
    let material: Uint8Array | null = null;
    for (const channel of channels) {
      if (channel === 'height') {
        height = readFloat64s(reader, length);
        if (id.level > 0) {
          const edge = (): Float64Array => readFloat64s(reader, quads + 1);
          coarserEdges = {e: edge(), n: edge(), w: edge(), s: edge()};
        }
      } else if (channel === 'material') {
        material = readUint8s(reader, length);
      }
    }
    reader.end();
    return {type, id, channels, quads, height, coarserEdges, material};
  }

  const id: BrickId = {level: reader.u32(), i: reader.i32(), j: reader.i32(), k: reader.i32()};
  const edge = reader.u32();
  if (edge < 1 || edge > MAX_BRICK_EDGE) {
    throw new DecodingError(`brick edge ${edge} is outside [1, ${MAX_BRICK_EDGE}]`);
  }
  const channels = readMask(reader, allowedMask, allowed);
  const length = edge * edge * edge;
  let density: Float64Array | null = null;
  let material: Uint8Array | null = null;
  let fluid: Uint8Array | null = null;
  for (const channel of channels) {
    if (channel === 'density') {
      density = readFloat64s(reader, length);
    } else if (channel === 'material') {
      material = readUint8s(reader, length);
    } else if (channel === 'fluid') {
      fluid = readUint8s(reader, length);
    }
  }
  reader.end();
  return {type, id, channels, edge, density, material, fluid};
}

function readMask(reader: CanonicalReader, allowedMask: number, allowed: readonly Channel[]): Channel[] {
  const mask = reader.u32();
  if (mask === 0) throw new DecodingError('a product must carry at least one channel');
  if ((mask & ~allowedMask) !== 0) {
    throw new DecodingError(`channel mask 0x${mask.toString(16)} names a channel this product type does not have`);
  }
  return CHANNELS.filter(channel => (mask & CHANNEL_BITS[channel]) !== 0 && allowed.includes(channel));
}

function readFloat64s(reader: CanonicalReader, count: number): Float64Array {
  const values = new Float64Array(count);
  for (let index = 0; index < count; index++) values[index] = reader.f64();
  return values;
}

function readUint8s(reader: CanonicalReader, count: number): Uint8Array {
  const values = new Uint8Array(count);
  for (let index = 0; index < count; index++) values[index] = reader.u8();
  return values;
}

/** The content hash of a product: SHA-256 of its canonical bytes. */
export function hashProduct(product: Product): string {
  return contentHash(encodeProduct(product));
}
