/**
 * A BroadcastChannel for tests: every instance with the same name hears the messages of all the OTHERS (never its own), like tabs of one browser.
 * Delivery is a microtask later, as in a browser (never inside `postMessage`).
 */
export class FakeBroadcastChannel {
  static all = new Set<FakeBroadcastChannel>();
  static reset() {
    FakeBroadcastChannel.all.clear();
  }

  onmessage: ((ev: MessageEvent) => void) | null = null;
  closed = false;

  constructor(readonly name: string) {
    FakeBroadcastChannel.all.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) throw new Error('InvalidStateError');
    for (const other of FakeBroadcastChannel.all) {
      if (other === this || other.name !== this.name || other.closed) continue;
      queueMicrotask(() => other.onmessage?.({ data } as MessageEvent));
    }
  }

  close(): void {
    this.closed = true;
    FakeBroadcastChannel.all.delete(this);
  }
}
