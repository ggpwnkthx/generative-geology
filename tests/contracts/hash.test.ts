// SHA-256 as the core implements it: the standard's own vectors, and agreement with a platform
// digest on inputs the vectors do not cover.
//
// The core cannot use `crypto` (tests/contracts/core-platform.test.ts), so its digest is written
// out in integer arithmetic. That is only safe if it is the real SHA-256: a subtly different
// function would still be deterministic and would still agree across runtimes, and nothing would
// notice until a hash met something outside this repository.
import {describe, expect, test} from 'bun:test';
import {contentHash, sha256, sha256Hex} from '@planet/core';
import {createHash} from 'node:crypto';

const hex = (bytes: Uint8Array): string => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');

/** The platform digest, which this test uses only as an independent reference. */
function platformSha256(message: Uint8Array): string {
  return createHash('sha256').update(message).digest('hex');
}

describe('sha256', () => {
  test.each([
    ['the empty message', '', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'a 448-bit message',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
    [
      'a message that crosses two block boundaries',
      'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
      'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
    ],
  ])('matches the standard vector for %s', (_label, message, expected) => {
    expect(sha256Hex(Uint8Array.from(message, character => character.charCodeAt(0)))).toBe(expected);
  });

  test('matches the standard vector for one million a characters', () => {
    const message = new Uint8Array(1_000_000).fill(0x61);
    expect(sha256Hex(message)).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  test('agrees with a platform digest at every length around a block boundary', () => {
    // 55, 56, 63, 64 and 65 bytes are where padding and the length field change the block count.
    for (let length = 0; length <= 200; length++) {
      const message = Uint8Array.from({length}, (_unused, index) => (index * 31 + 7) & 0xff);
      expect(sha256Hex(message)).toBe(platformSha256(message));
    }
  });

  test('agrees with a platform digest on inputs that are not text', () => {
    let state = 0x2545f491;
    const next = (): number => {
      state = (Math.imul(state, 1103515245) + 12345) | 0;
      return (state >>> 16) & 0xff;
    };
    for (const length of [1, 17, 64, 1000, 4096]) {
      const message = Uint8Array.from({length}, () => next());
      expect(sha256Hex(message)).toBe(platformSha256(message));
    }
  });

  test('returns 32 bytes and 64 lowercase hexadecimal digits', () => {
    const digest = sha256(Uint8Array.of(1, 2, 3));
    expect(digest.length).toBe(32);
    expect(hex(digest)).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex(Uint8Array.of(1, 2, 3))).toBe(hex(digest));
  });

  test('does not modify or retain its input', () => {
    const message = Uint8Array.of(1, 2, 3);
    const before = [...message];
    sha256(message);
    expect([...message]).toEqual(before);
  });

  test('refuses anything that is not a byte string', () => {
    expect(() => sha256('abc' as unknown as Uint8Array)).toThrow(TypeError);
    expect(() => sha256([1, 2, 3] as unknown as Uint8Array)).toThrow(TypeError);
  });

  test('the content hash is the same digest, named for the protocol', () => {
    const message = Uint8Array.of(9, 9, 9);
    expect(contentHash(message)).toBe(sha256Hex(message));
  });
});
