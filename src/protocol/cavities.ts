// Which bricks natural cavities may open under a surface cell.
//
// The ground is a heightfield, which patches show, except where a cavity or a dig opens it. Those
// places are drawn from bricks. The edited-product index names the bricks edits have changed, and
// this answer names the ones the planet was formed with, so the two together are all there are.
import type {BrickId, PatchId} from '@planet/core';
import {parseBrickId} from './edits.ts';
import {parseProductIdentity} from './products.ts';
import {parsed, PROTOCOL_VERSION, refused, type ParseResult} from './version.ts';

export type CavitiesResponse = {
  readonly protocolVersion: string;
  readonly cell: PatchId;
  /** In ascending order. A few may turn out to be solid. */
  readonly bricks: readonly BrickId[];
};

/** Parses the answer as a client receives it. */
export function parseCavitiesResponse(body: unknown): ParseResult<CavitiesResponse> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return refused('a list of cavities must be a JSON object');
  const response = body as Record<string, unknown>;
  if (response['protocolVersion'] !== PROTOCOL_VERSION) return refused('unsupported protocol version');
  const cell = parseProductIdentity({type: 'patch', id: response['cell']});
  if (cell === null || cell.type !== 'patch') return refused('cell must be {face, level, x, y}');
  if (!Array.isArray(response['bricks'])) return refused('bricks must be an array');
  const bricks: BrickId[] = [];
  for (const entry of response['bricks']) {
    const brick = parseBrickId(entry);
    if (brick === null) return refused('a brick needs integer level, i, j and k');
    bricks.push(brick);
  }
  return parsed({protocolVersion: PROTOCOL_VERSION, cell: cell.id, bricks});
}
