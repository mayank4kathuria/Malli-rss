export interface UpdateEvent {
  type: 'update';
  reason: 'refresh' | 'source' | 'scheduler';
  sourceId?: number;
  added?: number;
  error?: string | null;
  at: string;
}

type Listener = (event: UpdateEvent) => void;

export class EventBus {
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(event: Omit<UpdateEvent, 'type' | 'at'> & { type?: 'update' }): void {
    const full: UpdateEvent = { ...event, type: 'update', at: new Date().toISOString() };
    for (const listener of this.listeners) {
      try {
        listener(full);
      } catch {
        // A broken subscriber must never affect fetching.
      }
    }
  }
}
