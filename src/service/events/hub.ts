// The event hub: who is listening to a world, and what they are told.
//
// BUILD_PLAN.md, "Service protocol": one long-lived stream per page carries revision notices and
// job progress, and old events are never replayed — every connection begins with the current state
// and then receives live updates. This hub is the live half: the world store publishes head and
// index changes, the job registry publishes job states, and each open stream forwards what belongs
// to its world.
//
// Events are routed by world so a stream never sees another world's edits or jobs. Authorization
// arrives in sprint 08; routing by world is the shape it will need.
import type {EventMessage} from '@planet/protocol';

export type EventListener = (message: EventMessage) => void;

export class EventHub {
  readonly #listeners = new Map<string, Set<EventListener>>();

  /** Subscribes to a world's events. Returns a function that unsubscribes. */
  subscribe(worldId: string, listener: EventListener): () => void {
    let listeners = this.#listeners.get(worldId);
    if (listeners === undefined) {
      listeners = new Set();
      this.#listeners.set(worldId, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = this.#listeners.get(worldId);
      if (current === undefined) return;
      current.delete(listener);
      if (current.size === 0) this.#listeners.delete(worldId);
    };
  }

  /** Sends a message to every stream of a world. */
  publish(worldId: string, message: EventMessage): void {
    const listeners = this.#listeners.get(worldId);
    if (listeners === undefined) return;
    for (const listener of [...listeners]) listener(message);
  }

  /** How many streams are open for a world. */
  listenersFor(worldId: string): number {
    return this.#listeners.get(worldId)?.size ?? 0;
  }
}
