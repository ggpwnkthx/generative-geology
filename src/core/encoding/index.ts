// The canonical encoding: bytes in, bytes out, and the hash that stands for them.
export {CanonicalReader, CanonicalWriter, DecodingError, EncodingError} from './bytes.ts';
export {contentHash, sha256, sha256Hex} from './hash.ts';
export {FEATURE_TYPES, type Feature, type FeaturePiece, type FeaturePoint, type FeatureType} from './features.ts';
export {
  BRICK_CHANNELS,
  CHANNELS,
  ENCODING_VERSION,
  FEATURE_CHANNELS,
  PATCH_CHANNELS,
  PATCH_EDGES,
  PRODUCT_TYPES,
  channelBit,
  channelsOfType,
  decodeProduct,
  encodeProduct,
  hashProduct,
  isChannel,
  isProductType,
  type BrickId,
  type BrickProduct,
  type Channel,
  type CoarserEdges,
  type FeatureSetProduct,
  type PatchId,
  type PatchProduct,
  type Product,
  type ProductType,
} from './products.ts';
export {InvalidTextError, assertWellFormed, decodeUtf8, encodeUtf8} from './utf8.ts';
