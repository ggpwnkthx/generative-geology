// Digging in the viewer: through the client's edit queue, and drawn from the answer.
//
// The queue stores a dig before it is sent, sends it again when no answer comes, and keeps the order
// (src/client/edits/queue.ts). What the answer rebuilt is drawn from the answer; see stream.ts.
import {
  BrowserTabs,
  editTransport,
  IndexedDbEditStorage,
  EditQueue,
  type EditQueueState,
  type EditSettlement,
  type EditStorage,
  type EditTabs,
  type ProductClient,
} from '@planet/client';
import type {EditResponse} from '@planet/protocol';
import type {Vec3} from '@planet/core';
import type {FixedLevelStream} from './stream.ts';

/** The radius of a dig, in metres: the slice's tunnels are dug with the same. */
export const DIG_RADIUS_METERS = 2;

/** About ten digs a second while digging goes on (docs/numbers.md, "Continuous digging"). */
export const DIG_INTERVAL_MS = 100;

export type DigReport = {
  readonly applied: number;
  /** The reason the last dig that was not applied was not. */
  readonly refused: string | null;
  /** Why no digs are being sent, for the person to read, or null while they are. None is lost by it. */
  readonly paused: string | null;
  readonly waiting: number;
  /** From the click to the frame that shows it, for the last dig that has been drawn. */
  readonly lastMs: number | null;
  /** What the answer to the last dig brought: its products, and their size as sent. */
  readonly lastProducts: number;
  readonly lastBytes: number;
};

/** What to tell the person about the state of the queue, or null when it is sending. */
export function describePause(state: EditQueueState): string | null {
  if (state.kind === 'running') return null;
  if (state.kind === 'out-of-date') return 'this page is out of date: reload it, and the digs that wait are sent';
  return `digging is paused: ${state.kind}`;
}

/** The overlay's line about digging. */
export function formatDigs({applied, waiting, lastMs, lastProducts, lastBytes, refused, paused}: DigReport): string {
  return [
    `digs     ${applied} applied · ${waiting} waiting`,
    ...(lastMs === null
      ? []
      : [`the last drawn after ${lastMs.toFixed(0)} ms, from ${lastProducts} products in ${(lastBytes / 1024).toFixed(0)} KB packed`]),
    ...(refused === null ? [] : [refused]),
    ...(paused === null ? [] : [paused]),
  ].join(' · ');
}

export type DiggerOptions = {
  readonly baseUrl: string;
  readonly client: ProductClient;
  readonly userId: string;
  /** Injected for tests; the browser's own by default. */
  readonly storage?: EditStorage | undefined;
  readonly tabs?: EditTabs | undefined;
};

export class Digger {
  #queue: EditQueue | null = null;
  #stream: FixedLevelStream | null = null;
  /** When each dig was asked for, until it is on screen, and whether its outcome is known. */
  readonly #clicks = new Map<string, {readonly at: number; applied: boolean}>();
  #applied = 0;
  #refused: string | null = null;
  #lastMs: number | null = null;
  #lastProducts = 0;
  #lastBytes = 0;

  private constructor() {}

  /** Opens the queue of this user and world. The client must have connected. */
  static async open(options: DiggerOptions): Promise<Digger> {
    const {baseUrl, client, userId} = options;
    const digger = new Digger();
    const send = editTransport({baseUrl, client});
    digger.#queue = await EditQueue.open({
      userId,
      worldId: client.worldId,
      storage: options.storage ?? new IndexedDbEditStorage(),
      tabs: options.tabs ?? new BrowserTabs(),
      worldRevision: () => client.worldRevision,
      send: async (edit, signal) => {
        const response = await send(edit, signal);
        digger.#answered(response);
        return response;
      },
      onSettled: settlement => digger.#settled(settlement),
    });
    return digger;
  }

  /** The stream that shows this digger's world. */
  shownBy(stream: FixedLevelStream): void {
    this.#stream = stream;
  }

  get waiting(): number {
    return this.#queue?.unconfirmed.length ?? 0;
  }

  get report(): DigReport {
    return {
      applied: this.#applied,
      refused: this.#refused,
      paused: this.#queue === null ? null : describePause(this.#queue.state),
      waiting: this.waiting,
      lastMs: this.#lastMs,
      lastProducts: this.#lastProducts,
      lastBytes: this.#lastBytes,
    };
  }

  /** Digs a sphere at a planet-fixed position. Resolves with the edit's id once it is stored. */
  async dig(centre: Vec3, radiusMeters: number = DIG_RADIUS_METERS, clickedAt: number = performance.now()): Promise<string> {
    const editId = await this.#queue!.enqueue({kind: 'dig', centre, radiusMeters});
    this.#clicks.set(editId, {at: clickedAt, applied: false});
    return editId;
  }

  /** Told after a frame that showed everything the stream knows: the digs applied by now are on screen. */
  drawn(at: number): void {
    for (const [editId, click] of this.#clicks) {
      if (!click.applied) continue;
      this.#lastMs = at - click.at;
      this.#clicks.delete(editId);
    }
  }

  close(): void {
    this.#queue?.close();
  }

  #answered(response: EditResponse): void {
    if (response.outcome.status === 'applied') {
      this.#lastProducts = response.rebuiltProducts.length;
      this.#lastBytes = response.rebuiltProducts.reduce((sum, {bytes}) => sum + bytes.length, 0);
    }
    this.#stream?.takeAnswer(response);
  }

  #settled(settlement: EditSettlement): void {
    if (settlement.status === 'applied') {
      this.#applied++;
      const click = this.#clicks.get(settlement.editId);
      if (click !== undefined) click.applied = true;
    } else {
      this.#clicks.delete(settlement.editId);
      this.#refused = settlement.status === 'expired' ? 'a dig expired' : settlement.reason;
    }
    // Nothing more may be on its way, so what the answers left out is fetched now.
    this.#stream?.refresh();
  }
}
