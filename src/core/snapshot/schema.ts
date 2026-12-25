// Shapes that both check untrusted data and write it canonically.
//
// A snapshot arrives as parsed JSON: from a file for the hand-written slice, from the database
// later. One description per type does two jobs, so they cannot drift apart: `read` turns unknown
// data into the typed value or says where it is wrong, and `write` gives the canonical bytes that
// the snapshot hash is taken over. Fields are written in the order they are declared here, never
// in the order an object happens to hold them.
import type {CanonicalWriter} from '../encoding/bytes.ts';

/** Thrown when snapshot or drainage data is not usable. The message starts with where. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Written with method syntax, so that a shape of any type can stand in a list of shapes. */
export type Shape<T> = {
  /** @throws {SnapshotError} naming the path of the first value that does not fit. */
  read(data: unknown, path: string): T;
  write(writer: CanonicalWriter, value: T): void;
};

/** The type a shape describes. */
export type Shaped<S> = S extends Shape<infer T> ? T : never;

/** A finite number in a closed range. Negative zero is read as zero. */
export function number(low = -Infinity, high = Infinity): Shape<number> {
  return {
    read: (data, path) => {
      if (typeof data !== 'number' || !(data > -Infinity && data < Infinity) || data < low || data > high) {
        throw new SnapshotError(`${path}: expected a number in [${low}, ${high}]`);
      }
      return data === 0 ? 0 : data;
    },
    write: (writer, value) => void writer.f64(value),
  };
}

/** An unsigned integer in a closed range. */
export function integer(low = 0, high = 0xffffffff): Shape<number> {
  return {
    read: (data, path) => {
      if (typeof data !== 'number' || !Number.isInteger(data) || data < low || data > high) {
        throw new SnapshotError(`${path}: expected an integer in [${low}, ${high}]`);
      }
      return data === 0 ? 0 : data;
    },
    write: (writer, value) => void writer.u32(value),
  };
}

export const text: Shape<string> = {
  read: (data, path) => {
    if (typeof data !== 'string' || data === '') throw new SnapshotError(`${path}: expected text`);
    return data;
  },
  write: (writer, value) => void writer.text(value),
};

/** One of a fixed list of words, written as its position in the list. */
export function oneOf<const W extends string>(words: readonly W[]): Shape<W> {
  return {
    read: (data, path) => {
      const word = words.find(candidate => candidate === data);
      if (word === undefined) throw new SnapshotError(`${path}: expected one of ${words.join(', ')}`);
      return word;
    },
    write: (writer, value) => void writer.u32(words.indexOf(value)),
  };
}

export function nullable<T>(shape: Shape<T>): Shape<T | null> {
  return {
    read: (data, path) => (data === null ? null : shape.read(data, path)),
    write: (writer, value) => {
      writer.u8(value === null ? 0 : 1);
      if (value !== null) shape.write(writer, value);
    },
  };
}

export function list<T>(shape: Shape<T>, least = 0): Shape<readonly T[]> {
  return {
    read: (data, path) => {
      if (!Array.isArray(data)) throw new SnapshotError(`${path}: expected a list`);
      if (data.length < least) throw new SnapshotError(`${path}: expected at least ${least} entries`);
      return data.map((entry: unknown, index) => shape.read(entry, `${path}[${index}]`));
    },
    write: (writer, values) => {
      writer.u32(values.length);
      for (const value of values) shape.write(writer, value);
    },
  };
}

/** Two or more values of fixed shapes, as a JSON list. */
export function tuple<const T extends readonly unknown[]>(
  ...shapes: {readonly [K in keyof T]: Shape<T[K]>}
): Shape<T> {
  const entries = shapes as readonly Shape<unknown>[];
  return {
    read: (data, path) => {
      if (!Array.isArray(data) || data.length !== entries.length) {
        throw new SnapshotError(`${path}: expected a list of ${entries.length}`);
      }
      return entries.map((shape, index) => shape.read(data[index], `${path}[${index}]`)) as unknown as T;
    },
    write: (writer, value) => entries.forEach((shape, index) => shape.write(writer, value[index])),
  };
}

type Field = readonly [name: string, shape: Shape<unknown>];
type FieldsOf<F extends readonly (readonly [string, unknown])[]> = {
  readonly [E in F[number] as E[0]]: E[1] extends Shape<infer T> ? T : never;
};

/** An object with exactly these fields. The order of the fields is part of the encoding. */
export function record<const F extends readonly (readonly [string, Shape<unknown>])[]>(
  fields: F,
): Shape<FieldsOf<F>> {
  const entries = fields as unknown as readonly Field[];
  return {
    read: (data, path) => {
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        throw new SnapshotError(`${path}: expected an object`);
      }
      const source = data as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(source)) {
        if (!entries.some(entry => entry[0] === name)) throw new SnapshotError(`${path}: unknown field "${name}"`);
      }
      const value: Record<string, unknown> = {};
      for (const [name, shape] of entries) value[name] = shape.read(source[name], `${path}.${name}`);
      return value as FieldsOf<F>;
    },
    write: (writer, value) => {
      const source = value as Record<string, unknown>;
      for (const [name, shape] of entries) shape.write(writer, source[name]);
    },
  };
}

/** One of several records, told apart by their `kind`. */
export function byKind<const V extends Readonly<Record<string, Shape<unknown>>>>(
  kinds: readonly (keyof V & string)[],
  variants: V,
): Shape<{[K in keyof V]: V[K] extends Shape<infer T> ? T : never}[keyof V]> {
  type Value = {[K in keyof V]: V[K] extends Shape<infer T> ? T : never}[keyof V];
  const kindShape = oneOf(kinds);
  return {
    read: (data, path) => {
      const kind = kindShape.read((data as {kind?: unknown} | null)?.kind, `${path}.kind`);
      return variants[kind]!.read(data, path) as Value;
    },
    write: (writer, value) => {
      const {kind} = value as {kind: keyof V & string};
      kindShape.write(writer, kind);
      variants[kind]!.write(writer, value);
    },
  };
}
