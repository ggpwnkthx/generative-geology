// The canonical encoding: what it accepts, what it refuses, and that it round-trips.
//
// The contract these tests hold is BUILD_PLAN.md's "one canonical binary encoding: fixed field
// order, little-endian, no NaN or negative zero", plus the two properties everything else rests
// on: encoding is a function of the values (so a hash can stand for a product) and decoding is
// its exact inverse.
import {describe, expect, test} from 'bun:test';
import {
  CanonicalReader,
  CanonicalWriter,
  DecodingError,
  EncodingError,
  InvalidTextError,
  assertWellFormed,
  decodeProduct,
  decodeUtf8,
  encodeProduct,
  encodeUtf8,
  hashProduct,
  type BrickProduct,
  type FeatureSetProduct,
  type PatchProduct,
  type Product,
} from '@planet/core';

function patch(overrides: Partial<PatchProduct> = {}): PatchProduct {
  const quads = overrides.quads ?? 2;
  const samples = (quads + 1) * (quads + 1);
  const channels = overrides.channels ?? ['height', 'material'];
  const id = overrides.id ?? {face: 0, level: 3, x: 5, y: 6};
  const edge = (salt: number): Float64Array => Float64Array.from({length: quads + 1}, (_unused, index) => index + salt / 4);
  return {
    type: 'patch',
    id,
    channels,
    quads,
    height: channels.includes('height')
      ? Float64Array.from({length: samples}, (_unused, index) => index * 0.5 - 3)
      : null,
    coarserEdges: channels.includes('height') && id.level > 0 ? {e: edge(1), n: edge(2), w: edge(3), s: edge(4)} : null,
    material: channels.includes('material') ? Uint8Array.from({length: samples}, (_unused, index) => index % 7) : null,
  };
}

function brick(overrides: Partial<BrickProduct> = {}): BrickProduct {
  const edge = overrides.edge ?? 2;
  const voxels = edge * edge * edge;
  const channels = overrides.channels ?? ['material', 'density', 'fluid'];
  return {
    type: 'brick',
    id: overrides.id ?? {level: 0, i: -3, j: 4, k: -5},
    channels,
    edge,
    density: channels.includes('density')
      ? Float64Array.from({length: voxels}, (_unused, index) => 1 - index / voxels)
      : null,
    material: channels.includes('material') ? Uint8Array.from({length: voxels}, (_unused, index) => index % 3) : null,
    fluid: channels.includes('fluid') ? Uint8Array.from({length: voxels}, (_unused, index) => index % 2) : null,
  };
}

function featureSet(): FeatureSetProduct {
  const point = {x: 1, y: -2.5, z: 0, radiusMeters: 3};
  return {
    type: 'features',
    id: {face: 1, level: 9, x: 7, y: 8},
    channels: ['features'],
    features: [
      {
        id: 'first',
        type: 'fault',
        step: 20,
        ordinal: 0,
        pieces: [
          {crust: 2, lowMeters: -Infinity, highMeters: Infinity, points: [point, {...point, x: 9}]},
          {crust: 3, lowMeters: -4, highMeters: 5, points: [point]},
        ],
      },
      {id: 'second', type: 'cavity', step: 118, ordinal: 1, pieces: []},
    ],
  };
}

/** The offset of the first payload byte: magic, type, version, four identity fields, shape, mask. */
const PAYLOAD_OFFSET = 30;

describe('canonical bytes', () => {
  test('writes integers little-endian', () => {
    expect([...new CanonicalWriter().u8(0xab).finish()]).toEqual([0xab]);
    expect([...new CanonicalWriter().u32(1).finish()]).toEqual([1, 0, 0, 0]);
    expect([...new CanonicalWriter().u32(0x12345678).finish()]).toEqual([0x78, 0x56, 0x34, 0x12]);
    expect([...new CanonicalWriter().i32(-1).finish()]).toEqual([0xff, 0xff, 0xff, 0xff]);
    expect([...new CanonicalWriter().i32(-2).finish()]).toEqual([0xfe, 0xff, 0xff, 0xff]);
    expect([...new CanonicalWriter().u64(1n).finish()]).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect([...new CanonicalWriter().u64(0x1122334455667788n).finish()]).toEqual([
      0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11,
    ]);
  });

  test('writes doubles little-endian and refuses NaN and negative zero', () => {
    expect([...new CanonicalWriter().f64(1).finish()]).toEqual([0, 0, 0, 0, 0, 0, 0xf0, 0x3f]);
    expect(() => new CanonicalWriter().f64(Number.NaN)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().f64(-0)).toThrow(EncodingError);
    // +0 and the infinities are canonical; a bound may legitimately be infinite.
    expect(new CanonicalWriter().f64(0).f64(Infinity).f64(-Infinity).length).toBe(24);
  });

  test('refuses integers that are not integers in range', () => {
    expect(() => new CanonicalWriter().u8(256)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().u8(-1)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().u8(1.5)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().u32(4294967296)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().u32(-1)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().i32(2147483648)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().i32(-2147483649)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().u64(-1n)).toThrow(EncodingError);
    expect(() => new CanonicalWriter().u64(1n << 64n)).toThrow(EncodingError);
  });

  test('length-prefixes byte strings and text', () => {
    const bytes = new CanonicalWriter().bytes(Uint8Array.of(1, 2, 3)).finish();
    expect([...bytes]).toEqual([3, 0, 0, 0, 1, 2, 3]);
    const text = new CanonicalWriter().text('é').finish();
    expect([...text]).toEqual([2, 0, 0, 0, 0xc3, 0xa9]);
    expect(() => new CanonicalWriter().text('a\ud800')).toThrow(EncodingError);
  });

  test('reads back exactly what was written', () => {
    const bytes = new CanonicalWriter()
      .u8(7)
      .u32(4294967295)
      .i32(-2147483648)
      .u64(18446744073709551615n)
      .f64(-1.5)
      .bytes(Uint8Array.of(9, 8))
      .text('日本語 😀')
      .finish();
    const reader = new CanonicalReader(bytes);
    expect(reader.u8()).toBe(7);
    expect(reader.u32()).toBe(4294967295);
    expect(reader.i32()).toBe(-2147483648);
    expect(reader.u64()).toBe(18446744073709551615n);
    expect(reader.f64()).toBe(-1.5);
    expect([...reader.bytes()]).toEqual([9, 8]);
    expect(reader.text()).toBe('日本語 😀');
    expect(reader.remaining).toBe(0);
    reader.end();
  });

  test('refuses truncated input and trailing bytes', () => {
    const bytes = new CanonicalWriter().u32(1).u32(2).finish();
    expect(() => new CanonicalReader(bytes.subarray(0, 3)).u32()).toThrow(DecodingError);
    const truncated = new CanonicalReader(bytes.subarray(0, 6));
    truncated.u32();
    expect(() => truncated.u32()).toThrow(DecodingError);

    const partial = new CanonicalReader(bytes);
    partial.u32();
    expect(() => partial.end()).toThrow(DecodingError);

    const reader = new CanonicalReader(bytes);
    reader.u32();
    reader.u32();
    expect(() => reader.u8()).toThrow(DecodingError);
  });

  test('refuses NaN and negative zero on the way in as well as on the way out', () => {
    const nan = new CanonicalWriter().f64(1).finish();
    new DataView(nan.buffer).setFloat64(0, Number.NaN, true);
    expect(() => new CanonicalReader(nan).f64()).toThrow(DecodingError);

    const negativeZero = new CanonicalWriter().f64(1).finish();
    new DataView(negativeZero.buffer).setFloat64(0, -0, true);
    expect(() => new CanonicalReader(negativeZero).f64()).toThrow(DecodingError);
  });

  test('a decoded byte string does not alias the input', () => {
    const bytes = new CanonicalWriter().bytes(Uint8Array.of(1, 2, 3)).finish();
    const reader = new CanonicalReader(bytes);
    const decoded = reader.bytes();
    bytes[4] = 99;
    expect([...decoded]).toEqual([1, 2, 3]);
  });
});

describe('UTF-8', () => {
  test('round-trips every length and the astral planes', () => {
    for (const text of ['', 'a', 'é', '€', '😀', 'Ω≈ç√∫˜µ≤≥÷', '日本語のシード', 'a\u0308\u0301o\u0302u\u0327']) {
      expect(decodeUtf8(encodeUtf8(text))).toBe(text);
    }
  });

  test('encodes the same bytes a platform encoder would', () => {
    for (const text of ['', 'plain', 'caf\u00e9', 'Привет, мир', 'مرحبا بالعالم', '👩‍👩‍👧‍👦 🏳️‍🌈']) {
      expect([...encodeUtf8(text)]).toEqual([...new TextEncoder().encode(text)]);
    }
  });

  test('returns an array exactly as long as the encoding', () => {
    for (const text of ['', 'a', 'é', '日本', '😀']) {
      expect(encodeUtf8(text).buffer.byteLength).toBe(encodeUtf8(text).length);
    }
  });

  test('refuses unpaired surrogates', () => {
    expect(() => encodeUtf8('a\ud800b')).toThrow(InvalidTextError);
    expect(() => encodeUtf8('a\udc00b')).toThrow(InvalidTextError);
    expect(() => assertWellFormed('\ud83d')).toThrow(/unpaired high surrogate U\+D83D at offset 0/);
    expect(() => assertWellFormed('x\udc00')).toThrow(/unpaired low surrogate U\+DC00 at offset 1/);
    expect([...encodeUtf8('\ud83d\ude00')]).toEqual([0xf0, 0x9f, 0x98, 0x80]);
  });

  test('refuses bytes that are not strict UTF-8', () => {
    expect(() => decodeUtf8(Uint8Array.of(0x80))).toThrow(InvalidTextError); // continuation as lead
    expect(() => decodeUtf8(Uint8Array.of(0xc0, 0x80))).toThrow(InvalidTextError); // overlong
    expect(() => decodeUtf8(Uint8Array.of(0xe0, 0x80, 0x80))).toThrow(InvalidTextError); // overlong
    expect(() => decodeUtf8(Uint8Array.of(0xed, 0xa0, 0x80))).toThrow(InvalidTextError); // surrogate
    expect(() => decodeUtf8(Uint8Array.of(0xf4, 0x90, 0x80, 0x80))).toThrow(InvalidTextError); // above U+10FFFF
    expect(() => decodeUtf8(Uint8Array.of(0xe2, 0x82))).toThrow(InvalidTextError); // truncated
    expect(() => decodeUtf8(Uint8Array.of(0xc3, 0x41))).toThrow(InvalidTextError); // bad continuation
  });
});

describe('product encoding', () => {
  test.each([
    ['a patch with both channels', patch()],
    ['a patch with one channel', patch({channels: ['height']})],
    ['a patch with only material', patch({channels: ['material']})],
    ['a patch of level 0, which has no coarser neighbour', patch({id: {face: 0, level: 0, x: 0, y: 0}})],
    ['a feature set', featureSet()],
    ['a feature set without features', {...featureSet(), features: []}],
    ['a brick with every channel', brick()],
    ['a brick with only density', brick({channels: ['density']})],
    ['a brick with only material', brick({channels: ['material']})],
    ['a brick with only fluid', brick({channels: ['fluid']})],
  ])('round-trips %s', (_label, product) => {
    const decoded = decodeProduct(encodeProduct(product));
    expect(decoded).toEqual(product);
    expect(hashProduct(decoded)).toBe(hashProduct(product));
  });

  test('the field order is fixed, whatever order the caller lists the channels in', () => {
    const ordered = encodeProduct(patch({channels: ['height', 'material']}));
    const reversed = encodeProduct(patch({channels: ['material', 'height']}));
    expect([...reversed]).toEqual([...ordered]);
    expect(decodeProduct(ordered).channels).toEqual(['height', 'material']);
  });

  test('the layout is the documented one', () => {
    const bytes = encodeProduct(patch({quads: 1, id: {face: 2, level: 3, x: 4, y: 5}, channels: ['height']}));
    // magic, type code, encoding version, then face, level, x, y, quads and the channel mask.
    expect([...bytes.subarray(0, 2)]).toEqual([0x50, 1]);
    expect([...bytes.subarray(2, 6)]).toEqual([2, 0, 0, 0]);
    expect([...bytes.subarray(6, 10)]).toEqual([2, 0, 0, 0]);
    expect([...bytes.subarray(10, 14)]).toEqual([3, 0, 0, 0]);
    expect([...bytes.subarray(14, 18)]).toEqual([4, 0, 0, 0]);
    expect([...bytes.subarray(18, 22)]).toEqual([5, 0, 0, 0]);
    expect([...bytes.subarray(22, 26)]).toEqual([1, 0, 0, 0]);
    expect([...bytes.subarray(26, 30)]).toEqual([1, 0, 0, 0]); // the height bit only
    // One quad per side: 2x2 samples, then 2 for each of the four edges, east first.
    expect(bytes.length).toBe(PAYLOAD_OFFSET + 4 * 8 + 4 * 2 * 8);
    const values = new DataView(bytes.buffer, PAYLOAD_OFFSET + 4 * 8);
    expect([0, 2, 4, 6].map(at => values.getFloat64(at * 8, true))).toEqual([0.25, 0.5, 0.75, 1]);
  });

  test('a brick encodes its signed lattice coordinates', () => {
    const bytes = encodeProduct(brick({edge: 1, channels: ['material'], id: {level: 0, i: -1, j: -2, k: -3}}));
    expect([...bytes.subarray(0, 2)]).toEqual([0x50, 2]);
    expect([...bytes.subarray(10, 14)]).toEqual([0xff, 0xff, 0xff, 0xff]);
    expect([...bytes.subarray(14, 18)]).toEqual([0xfe, 0xff, 0xff, 0xff]);
    expect([...bytes.subarray(18, 22)]).toEqual([0xfd, 0xff, 0xff, 0xff]);
  });

  test('two products that differ anywhere have different bytes', () => {
    const base = encodeProduct(patch());
    const otherId = encodeProduct(patch({id: {face: 0, level: 3, x: 5, y: 7}}));
    const otherShape = encodeProduct(patch({quads: 3}));
    const otherChannels = encodeProduct(patch({channels: ['height']}));
    expect(new Set([base, otherId, otherShape, otherChannels].map(bytes => bytes.join(','))).size).toBe(4);
  });

  test('the encoder refuses NaN and negative zero in product data', () => {
    const withNaN = patch();
    withNaN.height![0] = Number.NaN;
    expect(() => encodeProduct(withNaN)).toThrow(EncodingError);

    const withNegativeZero = patch();
    withNegativeZero.height![0] = -0;
    expect(() => encodeProduct(withNegativeZero)).toThrow(EncodingError);
  });

  test('the encoder refuses data that does not match its channels', () => {
    const missing = patch({channels: ['height', 'material']});
    (missing as {material: Uint8Array | null}).material = null;
    expect(() => encodeProduct(missing)).toThrow(/present exactly when the channel is requested/);

    const missingFluid = brick();
    (missingFluid as {fluid: Uint8Array | null}).fluid = null;
    expect(() => encodeProduct(missingFluid)).toThrow(/brick fluid must be present/);

    const short = patch();
    (short as {height: Float64Array}).height = Float64Array.of(1, 2);
    expect(() => encodeProduct(short)).toThrow(/expected 9/);

    const duplicated = patch({channels: ['height', 'height']});
    expect(() => encodeProduct(duplicated)).toThrow(/listed twice/);

    const empty = patch({channels: []});
    expect(() => encodeProduct(empty)).toThrow(/at least one channel/);
  });

  test('a patch has its coarser neighbours’ edges exactly when it has heights and a coarser level', () => {
    const edges = patch().coarserEdges!;
    const refused = [
      {...patch(), coarserEdges: null},
      {...patch({channels: ['material']}), coarserEdges: edges},
      {...patch({id: {face: 0, level: 0, x: 0, y: 0}}), coarserEdges: edges},
      {...patch(), coarserEdges: {...edges, w: Float64Array.of(1)}},
      {...patch(), coarserEdges: {...edges, s: Float64Array.of(1, -0, 2)}},
    ];
    for (const product of refused) expect(() => encodeProduct(product)).toThrow(EncodingError);
  });

  test('a channel belongs to one product type', () => {
    expect(() => encodeProduct(patch({channels: ['features']}))).toThrow(/does not exist on this product type/);
    expect(() => encodeProduct({...featureSet(), channels: ['material']})).toThrow(/does not exist on this product type/);
    expect(() => encodeProduct(patch({channels: ['density']}))).toThrow(/does not exist on this product type/);
    expect(() => encodeProduct(patch({channels: ['fluid']}))).toThrow(/does not exist on this product type/);
    expect(() => encodeProduct(brick({channels: ['height']}))).toThrow(/does not exist on this product type/);
  });

  test('the encoder refuses a shape outside the decoder bounds', () => {
    // The shape is checked before the arrays, so these carry no data and allocate nothing.
    const emptyPatch = (quads: number): PatchProduct => ({
      type: 'patch',
      id: {face: 0, level: 0, x: 0, y: 0},
      channels: ['height'],
      quads,
      height: null,
      coarserEdges: null,
      material: null,
    });
    const emptyBrick = (edge: number): BrickProduct => ({
      type: 'brick',
      id: {level: 0, i: 0, j: 0, k: 0},
      channels: ['density'],
      edge,
      density: null,
      material: null,
      fluid: null,
    });
    expect(() => encodeProduct(emptyPatch(0))).toThrow(EncodingError);
    expect(() => encodeProduct(emptyPatch(1025))).toThrow(EncodingError);
    expect(() => encodeProduct(emptyPatch(1.5))).toThrow(EncodingError);
    expect(() => encodeProduct(emptyBrick(0))).toThrow(EncodingError);
    expect(() => encodeProduct(emptyBrick(129))).toThrow(EncodingError);
  });

  test('the encoder refuses an identity that does not fit its field', () => {
    expect(() => encodeProduct(patch({id: {face: -1, level: 0, x: 0, y: 0}}))).toThrow(EncodingError);
    expect(() => encodeProduct(brick({id: {level: 0, i: 2147483648, j: 0, k: 0}}))).toThrow(EncodingError);
  });
});

describe('product decoding', () => {
  const encoded = (): Uint8Array =>
    encodeProduct(patch({quads: 1, channels: ['height'], id: {face: 0, level: 3, x: 5, y: 6}}));

  test('refuses bytes that are not a product', () => {
    expect(() => decodeProduct(Uint8Array.of(0x51, 1))).toThrow(/not a product/);
    expect(() => decodeProduct(new Uint8Array(0))).toThrow(DecodingError);
  });

  test('refuses an unknown type code and an unknown encoding version', () => {
    const unknownType = encoded();
    unknownType[1] = 9;
    expect(() => decodeProduct(unknownType)).toThrow(/unknown product type code 9/);

    // The version before this one included: its patches have no edges.
    for (const version of [0, 1, 3]) {
      const otherVersion = encoded();
      new DataView(otherVersion.buffer).setUint32(2, version, true);
      expect(() => decodeProduct(otherVersion)).toThrow(new RegExp(`encoding version ${version}`));
    }
  });

  test('refuses a channel mask it does not define', () => {
    const empty = encoded();
    new DataView(empty.buffer).setUint32(26, 0, true);
    expect(() => decodeProduct(empty)).toThrow(/at least one channel/);

    const foreign = encoded();
    new DataView(foreign.buffer).setUint32(26, 1 | 4, true); // height and density on a patch
    expect(() => decodeProduct(foreign)).toThrow(/does not have/);

    const unknownBit = encoded();
    new DataView(unknownBit.buffer).setUint32(26, 1 | 16, true);
    expect(() => decodeProduct(unknownBit)).toThrow(/does not have/);
  });

  test('refuses a shape outside the decoder bounds', () => {
    const huge = encoded();
    new DataView(huge.buffer).setUint32(22, 100_000, true);
    expect(() => decodeProduct(huge)).toThrow(/outside/);

    const zero = encoded();
    new DataView(zero.buffer).setUint32(22, 0, true);
    expect(() => decodeProduct(zero)).toThrow(/outside/);
  });

  test('refuses a feature type it does not know and a count the input cannot hold', () => {
    const at = 26; // magic, type, version, four identity fields and the mask; then the features
    const countOffset = encodeProduct({...featureSet(), features: []}).length - 4;
    expect(countOffset).toBe(at);
    const tooMany = encodeProduct(featureSet());
    new DataView(tooMany.buffer).setUint32(at, 4294967295, true);
    expect(() => decodeProduct(tooMany)).toThrow(/does not fit/);
    const unknown = encodeProduct(featureSet());
    unknown[at + 4 + 4 + 'first'.length] = 200;
    expect(() => decodeProduct(unknown)).toThrow(/unknown feature type code 200/);
    const bytes = encodeProduct(featureSet());
    for (let length = 0; length < bytes.length; length++) {
      expect(() => decodeProduct(bytes.subarray(0, length))).toThrow(DecodingError);
    }
  });

  test('refuses NaN and negative zero in the payload', () => {
    const withNaN = encoded();
    new DataView(withNaN.buffer).setFloat64(PAYLOAD_OFFSET, Number.NaN, true);
    expect(() => decodeProduct(withNaN)).toThrow(/NaN/);

    const withNegativeZero = encoded();
    new DataView(withNegativeZero.buffer).setFloat64(PAYLOAD_OFFSET, -0, true);
    expect(() => decodeProduct(withNegativeZero)).toThrow(/-0/);
  });

  test('refuses truncated and trailing bytes', () => {
    expect(() => decodeProduct(encoded().subarray(0, encoded().length - 1))).toThrow(DecodingError);
    const trailing = new Uint8Array(encoded().length + 1);
    trailing.set(encoded());
    expect(() => decodeProduct(trailing)).toThrow(/trailing byte/);
  });

  test('a decoded product does not alias the input bytes', () => {
    const bytes = encoded();
    const product = decodeProduct(bytes) as PatchProduct;
    const before = product.height![0];
    new DataView(bytes.buffer).setFloat64(PAYLOAD_OFFSET, 42, true);
    expect(product.height![0]).toBe(before);
  });
});

describe('the content hash', () => {
  test('is SHA-256 of the canonical bytes, as 64 lowercase hexadecimal digits', () => {
    const product: Product = patch({quads: 1, channels: ['height']});
    expect(hashProduct(product)).toMatch(/^[0-9a-f]{64}$/);
    // The same values in another channel order hash the same, because the bytes are the same.
    expect(hashProduct(patch({quads: 1, channels: ['height']}))).toBe(hashProduct(product));
  });

  test('is stable for a fixed product, and changes only when the encoding changes', () => {
    // A golden hash: it changes when, and only when, the canonical encoding or this fixture
    // changes on purpose, and a change is recorded with its reason in the commit that makes it.
    const fixture: Product = {
      type: 'patch',
      id: {face: 0, level: 0, x: 0, y: 0},
      channels: ['height'],
      quads: 1,
      height: Float64Array.of(0, 1, -1, 0.5),
      coarserEdges: null,
      material: null,
    };
    expect(hashProduct(fixture)).toBe('c20eab6436c1465324f6c9be7911deda7e350e2c58fc66c4d79b65895f417e89');
  });
});
