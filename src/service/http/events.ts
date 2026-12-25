// `GET /events?worldId=…[&area=…]` — one long-lived stream per page.
//
// BUILD_PLAN.md, "Service protocol": every connection begins with the current world revision, the
// edited-product index for the client's area and the job states, followed by live updates; old
// events are never replayed, and an idle stream is kept open by a keep-alive message. The framing
// is server-sent events, which is a plain HTTP response body and therefore behaves the same over
// HTTP/1.1, HTTP/2 and HTTP/3.
//
// A stream lasts no longer than what allowed it: it closes when the session ends, by sign-out or by
// expiry, and when the world is deleted.
import {
  formatEventMessage,
  isId,
  parseBrickBox,
  PROTOCOL_VERSION,
  type BrickBox,
  type EventMessage,
} from '@planet/protocol';
import type {Caller} from '../auth/sign-in.ts';
import {indexFor} from '../edits/index.ts';
import {badRequest, notFound, worldHeaders, type ServiceContext} from './context.ts';

export function handleEvents(request: Request, context: ServiceContext, caller: Caller): Response {
  const url = new URL(request.url);
  const worldId = url.searchParams.get('worldId');
  if (worldId === null || !isId(worldId)) return badRequest('worldId must name a world');

  const state = context.authorize(caller.user, worldId);
  if (state === null) return notFound();

  const areaText = url.searchParams.get('area');
  let area: BrickBox | null = null;
  if (areaText !== null) {
    area = parseBrickBox(areaText);
    if (area === null) return badRequest('area must be <i0>.<j0>.<k0>.<i1>.<j1>.<k1>');
  }

  context.limits.egress(caller.user.id);

  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let forgetSession: (() => void) | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;

  const release = (): void => {
    closed = true;
    unsubscribe?.();
    unsubscribe = null;
    forgetSession?.();
    forgetSession = null;
    if (keepAlive !== null) clearInterval(keepAlive);
    keepAlive = null;
  };

  const close = (controller: ReadableStreamDefaultController<Uint8Array>): void => {
    if (closed) return;
    release();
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
          const bytes = encoder.encode(formatEventMessage(message));
          controller.enqueue(bytes);
          // A stream that is open stays open: what it goes over the budget by is owed.
          context.limits.sent(caller.user.id, bytes.length);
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

      unsubscribe = context.hub.subscribe(worldId, send, () => close(controller));
      if (context.signIn !== null && caller.session !== null) {
        forgetSession = context.signIn.sessions.onEnd(caller.session.key, () => close(controller));
      }
      keepAlive = setInterval(
        () => send({type: 'keep-alive', protocolVersion: PROTOCOL_VERSION}),
        context.eventsKeepAliveMs,
      );
      request.signal.addEventListener('abort', () => close(controller), {once: true});
    },
    cancel() {
      release();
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
