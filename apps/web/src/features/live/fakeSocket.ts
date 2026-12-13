/** A stand-in for the browser's `WebSocket`, for the live line's tests only: every socket the code opens is kept in `FakeSocket.all`, and the test plays the server. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  static last = (): FakeSocket => FakeSocket.all[FakeSocket.all.length - 1]!;

  url: string;
  sent: string[] = [];
  /** The code `close()` was called with (undefined: not closed by the app). */
  closedWith: number | undefined;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number): void {
    this.closedWith = code ?? 1005;
  }

  /** The server accepted the connection. */
  open(): void {
    this.onopen?.();
  }
  /** The server sent a JSON message (or, with a string, a raw text such as `pong`). */
  serve(msg: object | string): void {
    this.onmessage?.({ data: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
  /** The connection ended from the other side (or the network). */
  drop(code = 1006): void {
    this.onclose?.({ code });
  }
  fail(): void {
    this.onerror?.();
  }
}
