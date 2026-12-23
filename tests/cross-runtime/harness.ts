// Prints one JSON report of what the core produces for a fixed set of inputs. Run it under every
// tested runtime and architecture and compare the reports with compare.ts:
//
//   bun  tests/cross-runtime/harness.ts > report.json
//   node tests/cross-runtime/harness.ts > report.json
//
// Node needs no build step: it strips the types natively, and the core's imports carry their .ts
// extension. Node is here as the V8 representative — Bun is JavaScriptCore — so the two disagree
// wherever the platform leaks into a result.
//
// The skeleton hashes the seed normalization, the one piece of core that exists. It is also the
// piece most likely to differ between runtimes: NFC depends on the Unicode version a runtime
// ships, and a difference there would change a planet's identity. Sprint 02 adds the math-kernel
// vectors to this harness; the compare script fails on a row nobody has classified.

import {createHash} from 'node:crypto';
import {DEV_SEED, normalizeSeed} from '../../src/core/index.ts';

export type Report = {
  rt: string;
  arch: string;
  rows: Record<string, string>;
};

/**
 * Seed texts covering the cases normalization has to get right: precomposed and decomposed forms,
 * Hangul jamo, a singleton decomposition, scripts written right to left, combining marks, and
 * characters outside the basic multilingual plane. None contains an unpaired surrogate; those are
 * rejected, which tests/determinism/seed.test.ts checks.
 */
export const HARNESS_SEEDS: readonly string[] = [
  DEV_SEED,
  'plain-ascii-seed',
  'caf\u00e9',
  'cafe\u0301',
  '\u212bngstr\u00f6m',
  '\u1112\u1161\u11ab\u1100\u1173\u11af',
  'Ω≈ç√∫˜µ≤≥÷',
  'Привет, мир',
  'مرحبا بالعالم',
  'नमस्ते दुनिया',
  'สวัสดีชาวโลก',
  '日本語のシード',
  '\u{2000e}\u{20001}\u{2000b}',
  '👩‍👩‍👧‍👦 🏳️‍🌈',
  'a\u0308\u0301o\u0302u\u0327',
  'x'.repeat(1_000),
];

export function harnessReport(): Report {
  // Length-prefixed, so two seeds cannot run together into the same bytes.
  const hash = createHash('sha256');
  const length = new Uint8Array(4);
  for (const seed of HARNESS_SEEDS) {
    const bytes = normalizeSeed(seed);
    new DataView(length.buffer).setUint32(0, bytes.length, true);
    hash.update(length);
    hash.update(bytes);
  }
  const bunVersion = (process.versions as unknown as {bun?: string}).bun;
  return {
    rt: bunVersion ? `bun ${bunVersion}` : `node ${process.version}`,
    arch: process.arch,
    rows: {'seed-normalize': hash.digest('hex')},
  };
}

if (import.meta.main) console.log(JSON.stringify(harnessReport()));
