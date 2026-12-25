// The packed forms: they survive the round trip at every extreme, fit the documented widths, sort
// like their fields, and give each ID exactly one encoding.
import {describe, expect, test} from 'bun:test';
import {
  BRICK_AXIS_BITS,
  DecodingError,
  EncodingError,
  MAX_BRICK_INDEX,
  MAX_PATCH_LEVEL,
  MIN_BRICK_INDEX,
  brickIdFromString,
  brickIdToString,
  isBrickId,
  isPatchId,
  packBrickId,
  packPatchId,
  patchIdFromString,
  patchIdToString,
  unpackBrickId,
  unpackPatchId,
  type BrickId,
  type PatchId,
} from '@planet/core';
import {randomSequence} from './helpers.ts';

const PATCHES: readonly PatchId[] = Array.from({length: MAX_PATCH_LEVEL + 1}, (_unused, level) => {
  const last = 2 ** level - 1;
  return [0, 1, 2, 3, 4, 5].flatMap(face => [
    {face, level, x: 0, y: 0},
    {face, level, x: last, y: 0},
    {face, level, x: 0, y: last},
    {face, level, x: last, y: last},
    {face, level, x: Math.floor(last / 3), y: Math.floor(last / 7)},
  ]);
}).flat();

const AXIS_VALUES = [MIN_BRICK_INDEX, -398_188, -1, 0, 1, 398_187, MAX_BRICK_INDEX];
const BRICKS: readonly BrickId[] = AXIS_VALUES.flatMap(i =>
  AXIS_VALUES.flatMap(j => AXIS_VALUES.map(k => ({level: 0, i, j, k}))),
);

/** Ascending by each field in turn. */
function compareFields(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return 0;
}

describe('patch IDs', () => {
  test('survive both encodings, in 64 bits', () => {
    for (const id of PATCHES) {
      const packed = packPatchId(id);
      expect(packed >= 0n && packed < 1n << 64n).toBe(true);
      expect(unpackPatchId(packed)).toEqual(id);
      const text = patchIdToString(id);
      expect(text).toMatch(/^p[0-9a-f]{16}$/);
      expect(patchIdFromString(text)).toEqual(id);
    }
  });

  test('have the documented layout', () => {
    expect(packPatchId({face: 5, level: 17, x: 0x1abcd, y: 2})).toBe(
      (5n << 61n) | (17n << 56n) | (0x1abcdn << 28n) | 2n,
    );
    expect(patchIdToString({face: 0, level: 0, x: 0, y: 0})).toBe('p0000000000000000');
    expect(patchIdToString({face: 5, level: 28, x: 2 ** 28 - 1, y: 2 ** 28 - 1})).toBe('pbcffffffffffffff');
  });

  test('sort by face, level, x and y, as integers and as text', () => {
    const fields = (id: PatchId): number[] => [id.face, id.level, id.x, id.y];
    const unique = [...new Map(PATCHES.map(id => [patchIdToString(id), id])).values()];
    const expected = [...unique].sort((a, b) => compareFields(fields(a), fields(b)));
    const byInteger = [...unique].sort((a, b) => (packPatchId(a) < packPatchId(b) ? -1 : 1));
    const byText = [...unique].sort((a, b) => (patchIdToString(a) < patchIdToString(b) ? -1 : 1));
    expect(byInteger).toEqual(expected);
    expect(byText).toEqual(expected);
  });

  test('refuse cells that do not exist', () => {
    for (const id of [
      {face: 6, level: 0, x: 0, y: 0},
      {face: -1, level: 0, x: 0, y: 0},
      {face: 0, level: MAX_PATCH_LEVEL + 1, x: 0, y: 0},
      {face: 0, level: 3, x: 8, y: 0},
      {face: 0, level: 3, x: 0, y: 8},
      {face: 0, level: 3, x: 0.5, y: 0},
      {face: 0, level: 3, x: 0, y: NaN},
    ]) {
      expect(isPatchId(id)).toBe(false);
      expect(() => packPatchId(id)).toThrow(EncodingError);
      expect(() => patchIdToString(id)).toThrow(EncodingError);
    }
  });

  test('refuse integers no cell has', () => {
    for (const packed of [
      -1n,
      1n << 64n,
      packPatchId({face: 1, level: 1, x: 0, y: 0}) + (1n << 64n), // a second name for a real cell
      6n << 61n, // face 6
      7n << 61n, // face 7
      29n << 56n, // level 29
      31n << 56n, // level 31
      1n, // y = 1 at level 0
      1n << 28n, // x = 1 at level 0
      (3n << 56n) | (8n << 28n), // x = 8 at level 3
      (3n << 56n) | 8n, // y = 8 at level 3
    ]) {
      expect(() => unpackPatchId(packed)).toThrow(DecodingError);
    }
  });
});

describe('brick IDs', () => {
  test('survive both encodings, in 60 bits', () => {
    expect(MIN_BRICK_INDEX).toBe(-(2 ** (BRICK_AXIS_BITS - 1)));
    expect(MAX_BRICK_INDEX).toBe(2 ** (BRICK_AXIS_BITS - 1) - 1);
    for (const id of BRICKS) {
      const packed = packBrickId(id);
      expect(packed >= 0n && packed < 1n << 60n).toBe(true);
      expect(unpackBrickId(packed)).toEqual(id);
      const text = brickIdToString(id);
      expect(text).toMatch(/^b0[0-9a-f]{15}$/);
      expect(brickIdFromString(text)).toEqual(id);
    }
  });

  test('have the documented layout', () => {
    expect(brickIdToString({level: 0, i: MIN_BRICK_INDEX, j: 0, k: MAX_BRICK_INDEX})).toBe('b00000080000fffff');
    expect(packBrickId({level: 0, i: MIN_BRICK_INDEX, j: MIN_BRICK_INDEX, k: MIN_BRICK_INDEX + 3})).toBe(3n);
  });

  test('sort by i, j and k, across zero', () => {
    const fields = (id: BrickId): number[] => [id.i, id.j, id.k];
    const expected = [...BRICKS].sort((a, b) => compareFields(fields(a), fields(b)));
    expect([...BRICKS].sort((a, b) => (packBrickId(a) < packBrickId(b) ? -1 : 1))).toEqual(expected);
    expect([...BRICKS].sort((a, b) => (brickIdToString(a) < brickIdToString(b) ? -1 : 1))).toEqual(expected);
  });

  test('refuse bricks outside the lattice and every level but 0', () => {
    for (const id of [
      {level: 1, i: 0, j: 0, k: 0},
      {level: 0, i: MAX_BRICK_INDEX + 1, j: 0, k: 0},
      {level: 0, i: 0, j: MIN_BRICK_INDEX - 1, k: 0},
      {level: 0, i: 0, j: 0, k: 0.5},
      {level: 0, i: NaN, j: 0, k: 0},
    ]) {
      expect(isBrickId(id)).toBe(false);
      expect(() => packBrickId(id)).toThrow(EncodingError);
      expect(() => brickIdToString(id)).toThrow(EncodingError);
    }
    for (const packed of [-1n, 1n << 60n, 15n << 60n, 1n << 64n]) {
      expect(() => unpackBrickId(packed)).toThrow(DecodingError);
    }
  });
});

describe('one ID, one encoding', () => {
  test('any integer that unpacks packs back to itself', () => {
    const random = randomSequence(30);
    const word = (): bigint => BigInt(Math.floor(random() * 4294967296));
    let patches = 0;
    let bricks = 0;
    for (let i = 0; i < 50_000; i++) {
      // Half the time clear low bits, so that cells at coarse levels turn up too.
      const value = ((word() << 32n) | word()) & (i % 2 === 0 ? -1n : ~((1n << 56n) - 1n) | 0x7000_0007n);
      for (const [unpack, pack] of [
        [unpackPatchId, packPatchId],
        [unpackBrickId, packBrickId],
      ] as const) {
        let id;
        try {
          id = unpack(value);
        } catch (error) {
          expect(error).toBeInstanceOf(DecodingError);
          continue;
        }
        expect((pack as (id: PatchId | BrickId) => bigint)(id)).toBe(value);
        if (pack === packPatchId) patches++;
        else bricks++;
      }
    }
    expect(patches).toBeGreaterThan(100);
    expect(bricks).toBeGreaterThan(100);
  });

  test('text is refused unless it is exactly what the formatter writes', () => {
    const patch = patchIdToString({face: 5, level: 17, x: 0x1abcd, y: 2});
    const brick = brickIdToString({level: 0, i: -1, j: 10, k: -100});
    for (const [text, parse] of [
      [patch, patchIdFromString],
      [brick, brickIdFromString],
    ] as const) {
      expect(parse(text)).toBeDefined();
      for (const bad of [
        '',
        text.toUpperCase(),
        text[0] + text.slice(1).toUpperCase(),
        text.slice(1),
        text.slice(0, -1),
        `${text}0`,
        `${text}\n`,
        ` ${text}`,
        `${text[0]}0${text.slice(1)}`,
        `${text[0]}0x${text.slice(3)}`,
        `${text[0]}-${text.slice(2)}`,
        `${text.slice(0, -1)}_`,
        `${text.slice(0, -1)}\uff11`, // a full-width digit one
      ]) {
        expect(() => parse(bad)).toThrow(DecodingError);
      }
    }
    expect(() => patchIdFromString(brick)).toThrow(DecodingError);
    expect(() => brickIdFromString(patch)).toThrow(DecodingError);
  });
});
