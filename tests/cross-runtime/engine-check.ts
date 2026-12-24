// The engine check: which operations agree across engines, and which do not.
//
// Run with "bun tests/cross-runtime/engine-check.ts" and "node tests/cross-runtime/engine-check.ts",
// then compare the printed hashes. Node 24 strips the types natively, so the same TypeScript file
// runs on both engines; Node is here as the V8 representative (Bun is JavaScriptCore), which is
// what makes the disagreement on the forbidden operations visible.
//
// This script began as research/engine-check.ts and was promoted into the suite in sprint 02. It is
// the evidence behind the numeric policy: the allowed operations agree bit for bit, the forbidden
// ones do not, and the rows below are what the cross-runtime harness and the lint rule's allowlist
// were derived from. It is deliberately independent of src/core: it measures the engines, not the
// kernel, so it keeps its own project-owned sine.
//
// The first table is the one research note 03 records; its keys and hashes are unchanged. The
// "edge" table widens the check to the rest of the allowed operation set and to extreme arguments.
// Results that are NaN are mapped to a sentinel before hashing and counted, because NaN bit
// patterns are outside the hashed contract — the canonical encoder rejects NaN — while a change in
// how often NaN appears still shows up in the reported count.
//
// Type annotations here are deliberately erasable only, so Node can strip them without a build
// step. No enums, namespaces or parameter properties.
import {createHash} from 'node:crypto';

type Fn = (a: number, b: number) => number;
type EdgeResult = {hash: string; nans: number};

const N = 1_000_000;

let s = 0x9e3779b9;
const rnd = (): number => {
  s = Math.imul(s ^ (s >>> 15), 0x85ebca6b);
  s = (s + 0x6d2b79f5) | 0;
  return (s >>> 0) / 4294967296;
};

const xs = new Float64Array(N);
for (let i = 0; i < N; i++) xs[i] = (rnd() - 0.5) * 12;

const H = (f: Fn): string => {
  const o = new Float64Array(N);
  for (let i = 0; i < N; i++) o[i] = f(xs[i]!, xs[(i + 1) % N]!);
  return createHash('sha256').update(new Uint8Array(o.buffer)).digest('hex').slice(0, 16);
};

// Extreme and special arguments, cycled with alternating sign.
const EDGE: number[] = [
  0, 5e-324, 1e-320, 2.2250738585072014e-308, 1.7976931348623157e308,
  Infinity, NaN, 1e21, 1e-21, Math.PI, 1 / 3, 6, 7, 1.5, -0,
];
const xe = new Float64Array(N);
for (let i = 0; i < N; i++) xe[i] = (i % 2 ? -1 : 1) * EDGE[i % EDGE.length]!;

const SENTINEL = -1.5;
const HE = (f: Fn): EdgeResult => {
  const o = new Float64Array(N);
  let nans = 0;
  for (let i = 0; i < N; i++) {
    const v = f(xe[i]!, xe[(i + 1) % N]!);
    if (Number.isNaN(v)) {
      nans++;
      o[i] = SENTINEL;
    } else {
      o[i] = v;
    }
  }
  return {
    hash: createHash('sha256').update(new Uint8Array(o.buffer)).digest('hex').slice(0, 16),
    nans,
  };
};

// project-owned sine: + - * / % and floor only
const P = 1.5707963267948966;
const PL = 6.123233995736766e-17;
function sin(x: number): number {
  const k = Math.floor(x / P + 0.5);
  const r = x - k * P - k * PL;
  const z = r * r;
  const a =
    r +
    r * z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z / 6227020800)))));
  const c =
    1 + z * (-0.5 + z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600))))));
  const q = ((k % 4) + 4) % 4;
  return q === 0 ? a : q === 1 ? c : q === 2 ? -a : -c;
}

let e = 0;
for (const x of xs) e = Math.max(e, Math.abs(sin(x) - Math.sin(x)));

const t: Record<string, Fn> = {
  'arithmetic + sqrt': (a, b) => Math.sqrt(a * a + b * b) / (1 + a * b * a * b),
  'own sine': a => sin(a),
};

// The forbidden unary operations, recorded so the report shows that engines disagree on them.
const FORBIDDEN_UNARY = ['sin', 'cos', 'tan', 'atan', 'exp', 'sinh', 'cbrt'] as const;
for (const f of FORBIDDEN_UNARY) t['Math.' + f] = a => Math[f](a);
t['Math.pow'] = (a, b) => Math.pow(Math.abs(a), b);
t['Math.atan2'] = (a, b) => Math.atan2(a, b);
t['Math.hypot'] = (a, b) => Math.hypot(a, b);
t['Math.log'] = a => Math.log(Math.abs(a));

// The rest of the allowed set, over the same finite inputs. The two modulo entries hash alike by
// specification — the sign of a remainder follows the dividend — so equal hashes there are a
// check that both engines implement that rule, not a copy-paste mistake.
t['Math.fround'] = a => Math.fround(a);
t['Math.imul'] = (a, b) => Math.imul(a | 0, b | 0);
t['Math.floor'] = a => Math.floor(a);
t['Math.abs'] = a => Math.abs(a);
t['modulo, positive divisor'] = (a, b) => (a * b) % (Math.abs(b) + 1);
t['modulo, negative divisor'] = (a, b) => (a * b) % -(Math.abs(b) + 1);
t['signed zero (a*0)'] = a => a * 0;

// The allowed set over extreme arguments, with NaN counted rather than hashed.
const te: Record<string, Fn> = {
  'arithmetic + sqrt': (a, b) => Math.sqrt(a * a + b * b) / (1 + a * b * a * b),
  'own sine': a => sin(a),
  'Math.sqrt': a => Math.sqrt(a),
  'Math.fround': a => Math.fround(a),
  'Math.imul': (a, b) => Math.imul(a | 0, b | 0),
  'Math.floor': a => Math.floor(a),
  'Math.abs': a => Math.abs(a),
  'modulo, positive divisor': (a, b) => (a * b) % (Math.abs(b) + 1),
  'modulo, negative divisor': (a, b) => (a * b) % -(Math.abs(b) + 1),
  'signed zero (a*0)': a => a * 0,
};

const bunVersion = (process.versions as unknown as {bun?: string}).bun;
const rt = bunVersion ? `bun ${bunVersion}` : `node ${process.version}`;

console.log(
  JSON.stringify({
    rt,
    arch: process.arch,
    err: e,
    ...Object.fromEntries(Object.entries(t).map(([k, f]) => [k, H(f)])),
    edge: Object.fromEntries(Object.entries(te).map(([k, f]) => [k, HE(f)])),
  }),
);
