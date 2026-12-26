import { EventEmitter } from "node:events";

export type UserEvent =
  | { type: "cart" }
  | { type: "order"; order_id: string; status: string; restaurant: string };

/** In-process fan-out to a user's open browser tabs. A second app instance would need Postgres LISTEN/NOTIFY here. */
export class EventBus {
  private emitter = new EventEmitter().setMaxListeners(0);
  publish(userId: string, event: UserEvent) {
    this.emitter.emit(userId, event);
  }
  subscribe(userId: string, listener: (event: UserEvent) => void) {
    this.emitter.on(userId, listener);
    return () => void this.emitter.off(userId, listener);
  }
}
