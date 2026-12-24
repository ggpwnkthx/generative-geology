// The event stream: what a page receives, and the framing it arrives in.
//
// BUILD_PLAN.md, "Service protocol": one long-lived stream per page carries revision notices, job
// progress and validation hashes. Old events are never replayed — every connection begins with the
// current world revision, the edited-product index for the client's area and the job states, and
// then carries live updates — so regions need no shared event numbering.
//
// The framing is server-sent events: a named event and one line of JSON data, separated by blank
// lines. It is a plain HTTP response body, so it behaves the same over HTTP/1.1, HTTP/2 and
// HTTP/3 and the protocol code cannot depend on which one carries it.
import type {BrickId} from '@planet/core';
import {parseBrickId, parseIndexChange, type IndexChange} from './edits.ts';
import {isSigned32, isUnsigned32} from './numbers.ts';
import {parseProductIdentity, parseProductKey, type ProductIdentity} from './products.ts';
import {isRevision, type Revision} from './revision.ts';
import {isId, parsed, PROTOCOL_VERSION, refused, type ParseResult} from './version.ts';

/**
 * A box of bricks: the area a client asks the edited-product index for.
 *
 * The lattice geometry that decides which bricks a view really touches belongs to sprint 04; until
 * then the client names a box, and the service answers with what it holds inside it.
 */
export type BrickBox = {
  readonly i0: number;
  readonly j0: number;
  readonly k0: number;
  readonly i1: number;
  readonly j1: number;
  readonly k1: number;
};

/** One edited brick and the revision of the newest edit that touched it. */
export type EditedBrick = {readonly brick: BrickId; readonly revision: Revision};

/** One edited product and the revision that keys it. */
export type EditedProduct = {readonly identity: ProductIdentity; readonly revision: Revision};

/**
 * The edited-product index for an area: every edited product with the revision that keys it, plus
 * the edited bricks, around which the client widens its own culling bounds.
 */
export type EditedProductIndex = {
  readonly products: readonly EditedProduct[];
  readonly bricks: readonly EditedBrick[];
};

export type JobStateName = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** What one shared generation job is doing, and how many requests still need it. */
export type JobState = {
  /** The product key the job generates. */
  readonly key: string;
  readonly state: JobStateName;
  /** Requests that still need the job. A job with no interest left is cancelled. */
  readonly interest: number;
};

export type EventMessage =
  | {
      readonly type: 'snapshot';
      readonly protocolVersion: string;
      readonly worldId: string;
      readonly worldRevision: Revision;
      readonly index: EditedProductIndex;
      readonly jobs: readonly JobState[];
    }
  | {
      readonly type: 'revision';
      readonly protocolVersion: string;
      readonly worldId: string;
      readonly worldRevision: Revision;
      readonly changes: readonly IndexChange[];
    }
  | {readonly type: 'job'; readonly protocolVersion: string; readonly worldId: string; readonly job: JobState}
  | {readonly type: 'keep-alive'; readonly protocolVersion: string};

const EVENT_TYPES = ['snapshot', 'revision', 'job', 'keep-alive'] as const;

const JOB_STATES: readonly JobStateName[] = ['queued', 'running', 'done', 'failed', 'cancelled'];

/** The server-sent-event framing of a message. */
export function formatEventMessage(message: EventMessage): string {
  return `event: ${message.type}\ndata: ${JSON.stringify(message)}\n\n`;
}

/** The text form of a brick box: `<i0>.<j0>.<k0>.<i1>.<j1>.<k1>`. */
export function formatBrickBox(box: BrickBox): string {
  return `${box.i0}.${box.j0}.${box.k0}.${box.i1}.${box.j1}.${box.k1}`;
}

/** Parses a brick box, or null when the text is not one. */
export function parseBrickBox(text: string): BrickBox | null {
  if (typeof text !== 'string') return null;
  const parts = text.split('.');
  if (parts.length !== 6) return null;
  const values = parts.map(part => (/^-?(0|[1-9][0-9]*)$/.test(part) && part !== '-0' ? Number(part) : Number.NaN));
  const [i0, j0, k0, i1, j1, k1] = values;
  if (i0 === undefined || j0 === undefined || k0 === undefined || i1 === undefined || j1 === undefined || k1 === undefined) {
    return null;
  }
  if (![i0, j0, k0, i1, j1, k1].every(value => isSigned32(value))) return null;
  if (i0 > i1 || j0 > j1 || k0 > k1) return null;
  return {i0, j0, k0, i1, j1, k1};
}

function parseJobState(value: unknown): ParseResult<JobState> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('a job state must be an object');
  const job = value as Record<string, unknown>;
  if (typeof job['key'] !== 'string' || parseProductKey(job['key']) === null) {
    return refused('a job state needs a product key');
  }
  if (!JOB_STATES.includes(job['state'] as JobStateName)) return refused('unknown job state');
  if (!isUnsigned32(job['interest'])) return refused('a job state needs a non-negative interest count');
  return parsed({key: job['key'], state: job['state'] as JobStateName, interest: job['interest']});
}

function parseIndex(value: unknown): ParseResult<EditedProductIndex> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('an index must be an object');
  const index = value as Record<string, unknown>;
  if (!Array.isArray(index['products']) || !Array.isArray(index['bricks'])) {
    return refused('an index needs products and bricks');
  }
  const products: EditedProduct[] = [];
  for (const entry of index['products']) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return refused('an index product must be an object');
    }
    const record = entry as Record<string, unknown>;
    const identity = parseProductIdentity(record['identity']);
    if (identity === null || !isRevision(record['revision'])) {
      return refused('an index product needs a product identity and a revision');
    }
    products.push({identity, revision: record['revision']});
  }
  const bricks: EditedBrick[] = [];
  for (const entry of index['bricks']) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return refused('an index brick must be an object');
    const record = entry as Record<string, unknown>;
    const brick = parseBrickId(record['brick']);
    if (brick === null || !isRevision(record['revision'])) return refused('an index brick needs a brick and a revision');
    bricks.push({brick, revision: record['revision']});
  }
  return parsed({products, bricks});
}

/** Parses one event from the stream: its name and its data line. */
export function parseEventMessage(event: string, data: string): ParseResult<EventMessage> {
  if (!EVENT_TYPES.includes(event as (typeof EVENT_TYPES)[number])) {
    return refused(`unknown event name ${JSON.stringify(event)}`);
  }
  let body: unknown;
  try {
    body = JSON.parse(data);
  } catch {
    return refused('event data is not JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refused('event data must be an object');
  }
  const message = body as Record<string, unknown>;
  if (message['protocolVersion'] !== PROTOCOL_VERSION) {
    return refused(`unsupported protocol version ${JSON.stringify(message['protocolVersion'])}`);
  }
  if (message['type'] !== event) {
    return refused(`event named ${event} carries type ${JSON.stringify(message['type'])}`);
  }

  if (event === 'keep-alive') return parsed({type: 'keep-alive', protocolVersion: PROTOCOL_VERSION});

  if (event === 'job') {
    const job = parseJobState(message['job']);
    if (!job.ok) return job;
    if (!isId(message['worldId'])) return refused('worldId must be an identifier');
    return parsed({type: 'job', protocolVersion: PROTOCOL_VERSION, worldId: message['worldId'], job: job.value});
  }

  if (!isId(message['worldId'])) return refused('worldId must be an identifier');
  if (!isRevision(message['worldRevision'])) return refused('worldRevision must be {epoch, sequence}');

  if (event === 'snapshot') {
    const index = parseIndex(message['index']);
    if (!index.ok) return index;
    if (!Array.isArray(message['jobs'])) return refused('a snapshot needs the job states');
    const jobs: JobState[] = [];
    for (const state of message['jobs']) {
      const parsedState = parseJobState(state);
      if (!parsedState.ok) return parsedState;
      jobs.push(parsedState.value);
    }
    return parsed({
      type: 'snapshot',
      protocolVersion: PROTOCOL_VERSION,
      worldId: message['worldId'],
      worldRevision: message['worldRevision'],
      index: index.value,
      jobs,
    });
  }

  if (!Array.isArray(message['changes'])) return refused('a revision event needs its index changes');
  const changes: IndexChange[] = [];
  for (const change of message['changes']) {
    const parsedChange = parseIndexChange(change);
    if (!parsedChange.ok) return parsedChange;
    changes.push(parsedChange.value);
  }
  return parsed({
    type: 'revision',
    protocolVersion: PROTOCOL_VERSION,
    worldId: message['worldId'],
    worldRevision: message['worldRevision'],
    changes,
  });
}
