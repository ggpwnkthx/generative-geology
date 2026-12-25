// An edit schema version that never was, to show that an old one would still be accepted.
//
// It says the same as today's dig in another shape: the centre as a list, and the width of the sphere.
import {parseOperation, refused, type EditOperation, type ParseResult} from '@planet/protocol';

export const MADE_UP_VERSION = 1_001;

export function toMadeUp({centre, radiusMeters}: EditOperation): unknown {
  return {kind: 'bore', at: [centre.x, centre.y, centre.z], widthMeters: 2 * radiusMeters};
}

export function readMadeUp(value: unknown): ParseResult<EditOperation> {
  const {kind, at, widthMeters} = (value ?? {}) as Record<string, unknown>;
  if (kind !== 'bore' || !Array.isArray(at) || typeof widthMeters !== 'number') return refused('not a bore');
  const [x, y, z] = at as unknown[];
  return parseOperation({kind: 'dig', centre: {x, y, z}, radiusMeters: widthMeters / 2});
}
