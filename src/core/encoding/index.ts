// The canonical encoding: bytes in, bytes out, and the hash that stands for them.
export {CanonicalReader, CanonicalWriter, DecodingError, EncodingError} from './bytes.ts';
export {contentHash, sha256, sha256Hex} from './hash.ts';
export {
  BRICK_CHANNELS,
  CHANNELS,
  ENCODING_VERSION,
  PATCH_CHANNELS,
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
  type PatchId,
  type PatchProduct,
  type Product,
  type ProductType,
} from './products.ts';
export {InvalidTextError, assertWellFormed, decodeUtf8, encodeUtf8} from './utf8.ts';
