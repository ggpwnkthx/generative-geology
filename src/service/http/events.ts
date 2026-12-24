// `GET /events?worldId=…[&area=…]` — one long-lived stream per page.
//
// BUILD_PLAN.md, "Service protocol": every connection begins with the current world revision, the
// edited-product index for the client's area and the job states, followed by live updates; old
// events are never replayed, and an idle stream is kept open by a keep-alive message. The framing
// is server-sent events, which is a plain HTTP response body and therefore behaves the same over
// HTTP/1.1, HTTP/2 and HTTP/3.
import {
  formatEventMessage,
  isId,
  parseBrickBox,
  PROTOCOL_VERSION,
  type BrickBox,
  type EventMessage,
} from '@planet/protocol';
import {indexFor} from '../edits/index.ts';
import type {WorldState} from '../edits/state.ts';
import {UnknownWorldError} from '../edits/world.ts';
import {badRequest, notFound, worldHeaders, type ServiceContext} from './context.ts';

export function handleEvents(request: Request, context: ServiceContext): Response {
  const url = new URL(request.url);
  const worldId = url.searchParams.get('worldId');
  if (worldId === null || !isId(worldId)) return badRequest('worldId must name a world');

  let state: WorldState;
  try {
    state = context.worlds.state(worldId);
  } catch (error) {
    if (error instanceof UnknownWorldError) return notFound(`no world named ${worldId}`);
    throw error;
  }

  const areaText = url.searchParams.get('area');
  let area: BrickBox | null = null;
  if (areaText !== null) {
    area = parseBrickBox(areaText);
    if (area === null) return badRequest('area must be <i0>.<j0>.<k0>.<i1>.<j1>.<k1>');
  }

  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;

  const close = (controller: ReadableStreamDefaultController<Uint8Array>): void => {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    unsubscribe = null;
    if (keepAlive !== null) clearInterval(keepAlive);
    keepAlive = null;
    try {
      controller.close();
    } catch {
      // The stream was already closed by the client.
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (message: EventMessage): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatEventMessage(message)));
        } catch {
          close(controller);
        }
      };

      // The opening snapshot. Nothing before it is replayed: a stream carries what is true now and
      // then what changes.
      send({
        type: 'snapshot',
        protocolVersion: PROTOCOL_VERSION,
        worldId,
        worldRevision: state.head.revision,
        index: indexFor(state, area),
        jobs: context.products.jobStates(worldId),
      });

      unsubscribe = context.hub.subscribe(worldId, send);
      keepAlive = setInterval(
        () => send({type: 'keep-alive', protocolVersion: PROTOCOL_VERSION}),
        context.eventsKeepAliveMs,
      );
      request.signal.addEventListener('abort', () => close(controller), {once: true});
    },
    cancel() {
      closed = true;
      unsubscribe?.();
      unsubscribe = null;
      if (keepAlive !== null) clearInterval(keepAlive);
      keepAlive = null;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...worldHeaders(state.world),
      'content-type': 'text/event-stream',
      connection: 'keep-alive',
    },
  });
}
