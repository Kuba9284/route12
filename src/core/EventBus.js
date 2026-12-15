/** Minimal typed-by-convention event bus for decoupling systems. */
export class EventBus {
  constructor() { this._handlers = new Map(); }

  on(event, handler) {
    let set = this._handlers.get(event);
    if (!set) this._handlers.set(event, (set = new Set()));
    set.add(handler);
    return () => this.off(event, handler);
  }

  off(event, handler) { this._handlers.get(event)?.delete(handler); }

  emit(event, payload) {
    const set = this._handlers.get(event);
    if (!set) return;
    for (const h of [...set]) {
      try { h(payload); } catch (err) { console.error(`[EventBus] handler for "${event}" threw`, err); }
    }
  }
}
