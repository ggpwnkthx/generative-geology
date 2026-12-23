import {describe, expect, test} from 'bun:test';
import {DEV_SEED, InvalidSeedError, normalizeSeed} from '@planet/core';

const bytes = (text: string): number[] => [...normalizeSeed(text)];

describe('core smoke', () => {
  test('the fixed development seed is ASCII and round-trips', () => {
    expect(DEV_SEED).toMatch(/^[\x20-\x7e]+$/);
    expect(bytes(DEV_SEED)).toEqual([...DEV_SEED].map(character => character.charCodeAt(0)));
  });

  test('normalizing is idempotent in the sense that matters: the bytes are a function of the text', () => {
    const first = normalizeSeed(DEV_SEED);
    const second = normalizeSeed(DEV_SEED);
    expect(second).toEqual(first);
    expect(second.buffer).not.toBe(first.buffer);
  });

  test('the returned array is exactly as long as the encoded text', () => {
    // A view over a larger buffer would leak unrelated bytes into anything that hashes the array.
    for (const text of ['', 'a', 'é', '日本', '😀']) {
      expect(normalizeSeed(text).buffer.byteLength).toBe(normalizeSeed(text).length);
    }
  });
});

describe('normalizeSeed', () => {
  test('returns NFC bytes', () => {
    // Decomposed and precomposed forms of the same text normalize to the same bytes.
    expect(bytes('caf\u00e9')).toEqual([0x63, 0x61, 0x66, 0xc3, 0xa9]);
    expect(bytes('cafe\u0301')).toEqual(bytes('caf\u00e9'));
    // Hangul jamo compose; the Angstrom sign has a canonical singleton decomposition.
    expect(bytes('\u1112\u1161\u11ab')).toEqual(bytes('\ud55c'));
    expect(bytes('\u212b')).toEqual(bytes('\u00c5'));
  });

  test('encodes every UTF-8 length', () => {
    expect(bytes('A')).toEqual([0x41]);
    expect(bytes('é')).toEqual([0xc3, 0xa9]);
    expect(bytes('€')).toEqual([0xe2, 0x82, 0xac]);
    expect(bytes('😀')).toEqual([0xf0, 0x9f, 0x98, 0x80]);
    expect(bytes('')).toEqual([]);
  });

  test('leaves text that is already NFC alone', () => {
    const text = 'Ω≈ç√∫˜µ≤≥÷ — Привет — 日本語 — 😀';
    expect(bytes(text)).toEqual([...new TextEncoder().encode(text)]);
  });

  test('rejects unpaired surrogates', () => {
    expect(() => normalizeSeed('a\ud800b')).toThrow(InvalidSeedError);
    expect(() => normalizeSeed('a\udc00b')).toThrow(InvalidSeedError);
    expect(() => normalizeSeed('\ud83d')).toThrow(InvalidSeedError);
    expect(() => normalizeSeed('\ud83d\ud83d\ude00')).toThrow(InvalidSeedError);
    expect(() => normalizeSeed('\ud800')).toThrow(/unpaired high surrogate U\+D800 at offset 0/);
    expect(() => normalizeSeed('x\udc00')).toThrow(/unpaired low surrogate U\+DC00 at offset 1/);
  });

  test('accepts a valid surrogate pair', () => {
    expect(bytes('\ud83d\ude00')).toEqual([0xf0, 0x9f, 0x98, 0x80]);
  });
});
