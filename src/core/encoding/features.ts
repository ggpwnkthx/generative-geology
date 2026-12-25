// The features of a feature set: what formed where, as it lies today.
//
// A feature is geometry and identity, enough to draw it and to look it up. What the volume holds at a
// place is not read from here; it is sampled from the volume.
import {DecodingError, EncodingError, type CanonicalReader, type CanonicalWriter} from './bytes.ts';

/** Every feature type, in the order of its code, which starts at 1. A code is never reused. */
export const FEATURE_TYPES = ['fault', 'vein', 'intrusion', 'halo', 'cavity'] as const;
export type FeatureType = (typeof FEATURE_TYPES)[number];

/** A position in planet-fixed metres, and how far the feature reaches to each side of it. */
export type FeaturePoint = {readonly x: number; readonly y: number; readonly z: number; readonly radiusMeters: number};

/** A run of points on one piece of crust. A feature a rift has split has pieces on both sides. */
export type FeaturePiece = {
  readonly crust: number;
  /** The elevations between which the piece lies, in metres; a fault has no lower or upper end. */
  readonly lowMeters: number;
  readonly highMeters: number;
  readonly points: readonly FeaturePoint[];
};

export type Feature = {
  /** The stable ID as text: an event's, a regional feature's or a cavity network's. */
  readonly id: string;
  readonly type: FeatureType;
  /** The event that formed it. The step is its age: step 0 is the start of the history. */
  readonly step: number;
  readonly ordinal: number;
  readonly pieces: readonly FeaturePiece[];
};

/** The least bytes a feature, a piece and a point take, to refuse a count the input cannot hold. */
const FEATURE_BYTES = 17;
const PIECE_BYTES = 24;
const POINT_BYTES = 32;

export function writeFeatures(writer: CanonicalWriter, features: readonly Feature[]): void {
  writer.u32(features.length);
  for (const {id, type, step, ordinal, pieces} of features) {
    const code = FEATURE_TYPES.indexOf(type) + 1;
    if (code === 0) throw new EncodingError(`unknown feature type "${String(type)}"`);
    writer.text(id).u8(code).u32(step).u32(ordinal).u32(pieces.length);
    for (const {crust, lowMeters, highMeters, points} of pieces) {
      writer.u32(crust).f64(lowMeters).f64(highMeters).u32(points.length);
      for (const {x, y, z, radiusMeters} of points) writer.f64(x).f64(y).f64(z).f64(radiusMeters);
    }
  }
}

function readList<T>(reader: CanonicalReader, leastBytes: number, entry: () => T): T[] {
  const count = reader.u32();
  if (count * leastBytes > reader.remaining) throw new DecodingError(`a list of ${count} entries does not fit the input`);
  const list: T[] = [];
  for (let i = 0; i < count; i++) list.push(entry());
  return list;
}

export function readFeatures(reader: CanonicalReader): Feature[] {
  return readList(reader, FEATURE_BYTES, () => {
    const id = reader.text();
    const code = reader.u8();
    const type = FEATURE_TYPES[code - 1];
    if (type === undefined) throw new DecodingError(`unknown feature type code ${code}`);
    const step = reader.u32();
    const ordinal = reader.u32();
    const pieces = readList(reader, PIECE_BYTES, () => {
      const crust = reader.u32();
      const lowMeters = reader.f64();
      const highMeters = reader.f64();
      const points = readList(reader, POINT_BYTES, () => ({
        x: reader.f64(),
        y: reader.f64(),
        z: reader.f64(),
        radiusMeters: reader.f64(),
      }));
      return {crust, lowMeters, highMeters, points};
    });
    return {id, type, step, ordinal, pieces};
  });
}
