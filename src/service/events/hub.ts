// The event hub: who is listening to a world, and what they are told.
//
// BUILD_PLAN.md, "Service protocol": one long-lived stream per page carries revision notices and
// job progress, and old events are never replayed — every connection begins with the current state
// and then receives live updates. This hub is the live half: the world store publishes head and
// index changes, the job registry publishes job states, and each open stream forwards what belongs
// to its world.
//
// Events are routed by world so a stream never sees another world's edits or jobs. Whether a caller
// may listen to a world at all is decided before they subscribe (auth/authorize.ts).
import type {EventMessage} from '@planet/protocol';

export type EventListener = (message: EventMessage) => void;

type Subscription = {readonly listener: EventListener; readonly onWorldClosed: () => void};

export class EventHub {
  readonly #listeners = new Map<string, Set<Subscription>>();

  /**
   * Subscribes to a world's events. Returns a function that unsubscribes.
   *
   * `onWorldClosed` is called when the world is deleted: there will be nothing more to hear.
   */
  subscribe(worldId: string, listener: EventListener, onWorldClosed: () => void = () => undefined): () => void {
    const subscription: Subscription = {listener, onWorldClosed};
    let listeners = this.#listeners.get(worldId);
    if (listeners === undefined) {
      listeners = new Set();
      this.#listeners.set(worldId, listeners);
    }
    listeners.add(subscription);
    return () => {
      const current = this.#listeners.get(worldId);
      if (current === undefined) return;
      current.delete(subscription);
      if (current.size === 0) this.#listeners.delete(worldId);
    };
  }

  /** Sends a message to every stream of a world. */
  publish(worldId: string, message: EventMessage): void {
    const listeners = this.#listeners.get(worldId);
    if (listeners === undefined) return;
    for (const {listener} of [...listeners]) listener(message);
  }

  /** Ends every subscription to a world that has been deleted. */
  closeWorld(worldId: string): void {
    const listeners = this.#listeners.get(worldId);
    if (listeners === undefined) return;
    this.#listeners.delete(worldId);
    for (const {onWorldClosed} of [...listeners]) onWorldClosed();
  }

  /** How many streams are open for a world. */
  listenersFor(worldId: string): number {
    return this.#listeners.get(worldId)?.size ?? 0;
  }
}
