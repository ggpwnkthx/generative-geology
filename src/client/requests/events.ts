// The event stream, read over `fetch`.
//
// BUILD_PLAN.md, "Service protocol": one long-lived stream per page, and protocol code must not
// depend on which HTTP version carries it. `fetch` and a body reader are all this needs, so the
// same code works over HTTP/1.1, HTTP/2 and HTTP/3 — and, unlike `EventSource`, the stream can be
// closed from the client and its errors are ordinary exceptions.
//
// Reconnecting is not here: a stream that ends is reported, and the client keeps showing what it
// has. Reconnection, and what to do while a stream is down, belongs with the network faults of
// sprint 12.
import {formatBrickBox, parseEventMessage, type BrickBox, type EventMessage} from '@planet/protocol';

export type EventStreamOptions = {
  readonly worldId: string;
  /** The area whose edited-product index the stream opens with. */
  readonly area?: BrickBox | undefined;
  readonly onMessage: (message: EventMessage) => void;
  /** Called once, when the stream ends or fails. */
  readonly onClose?: ((reason: string) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Injected for tests; the platform `fetch` by default. */
  readonly fetch?: typeof fetch | undefined;
};

export class EventStream {
  readonly #url: string;
  readonly #options: EventStreamOptions;
  #controller: AbortController | null = null;
  #closed = false;

  constructor(baseUrl: string, options: EventStreamOptions) {
    const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    const query = `worldId=${encodeURIComponent(options.worldId)}${
      options.area === undefined ? '' : `&area=${encodeURIComponent(formatBrickBox(options.area))}`
    }`;
    this.#url = `${base}/events?${query}`;
    this.#options = options;
  }

  /** The URL this stream reads. */
  get url(): string {
    return this.#url;
  }

  /** True once the stream has been closed by this client. */
  get closed(): boolean {
    return this.#closed;
  }

  /** Reads the stream until it ends. Resolves when it has. */
  async run(): Promise<void> {
    const controller = new AbortController();
    this.#controller = controller;
    const external = this.#options.signal;
    const onExternalAbort = (): void => controller.abort();
    external?.addEventListener('abort', onExternalAbort, {once: true});

    try {
      // The platform fetch is called through a global reference, never through a stored copy: a
      // browser's fetch belongs to the global object and answers any other receiver with
      // "Illegal invocation". An injected fetch is called directly.
      const init = {headers: {accept: 'text/event-stream'}, signal: controller.signal};
      const override = this.#options.fetch;
      const response = await (override === undefined ? fetch(this.#url, init) : override(this.#url, init));
      if (!response.ok || response.body === null) {
        throw new Error(`the event stream answered ${response.status}`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        for (;;) {
          const index = buffer.indexOf('\n\n');
          if (index < 0) break;
          const frame = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          this.#deliver(frame);
        }
      }
      if (!this.#closed) this.#options.onClose?.('the stream ended');
    } catch (error) {
      if (!this.#closed) this.#options.onClose?.((error as Error).message);
    } finally {
      external?.removeEventListener('abort', onExternalAbort);
    }
  }

  /** Closes the stream. */
  close(): void {
    this.#closed = true;
    this.#controller?.abort();
  }

  #deliver(frame: string): void {
    let event = 'message';
    const data: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data.push(line.slice('data:'.length).trim());
      // A line that starts with a colon is a comment, which the format says to ignore.
    }
    const parsed = parseEventMessage(event, data.join('\n'));
    if (!parsed.ok) {
      if (!this.#closed) this.#options.onClose?.(`unreadable event: ${parsed.error}`);
      return;
    }
    this.#options.onMessage(parsed.value);
  }
}
