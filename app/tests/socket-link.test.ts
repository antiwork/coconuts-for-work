import { LOST, REFUSED, socketLink } from "@/lib/socket-link";

class FakeSocket {
  binaryType = "";
  sent: unknown[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: unknown) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
}

const made = () => {
  const socket = new FakeSocket();
  return { socket, ...socketLink(socket as unknown as WebSocket) };
};
const bytes = (...values: number[]) => Uint8Array.from(values).buffer;

describe("a socket of the relay, as the tunnel reads it", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("gives the binary messages in their order, to a reader that waits or to the next one", async () => {
    const { socket, link, opened } = made();
    socket.onopen?.();
    await opened;
    const waiting = link.next(1000);
    socket.onmessage?.({ data: bytes(1) });
    socket.onmessage?.({ data: bytes(2) });
    socket.onmessage?.({ data: bytes(3) });
    expect(Array.from(await waiting)).toEqual([1]);
    link.unread(Uint8Array.of(9));
    expect(Array.from(await link.next(1000))).toEqual([9]);
    expect(Array.from(await link.next(1000))).toEqual([2]);
    expect(socket.binaryType).toBe("arraybuffer");
  });

  it("a read that waits too long fails alone: the socket stays open", async () => {
    const { socket, link } = made();
    socket.onopen?.();
    const waiting = link.next(500);
    jest.advanceTimersByTime(501);
    await expect(waiting).rejects.toThrow("Your Mac did not answer in time.");
    expect(link.open()).toBe(true);
    socket.onmessage?.({ data: bytes(4) });
    expect(Array.from(await link.next(500))).toEqual([4]);
  });

  it("the words of the relay end the socket with their reason, and a pong does nothing", async () => {
    const { socket, link, ended } = made();
    socket.onopen?.();
    socket.onmessage?.({ data: "pong" });
    expect(link.open()).toBe(true);
    const waiting = link.next(1000);
    socket.onmessage?.({ data: JSON.stringify({ type: "error", code: "mac_offline" }) });
    await expect(waiting).rejects.toThrow("Your Mac does not answer. Check that it is awake.");
    expect(ended()).toBe("Your Mac does not answer. Check that it is awake.");
    expect(socket.closed).toBe(true);
    await expect(link.next(1000)).rejects.toThrow("Your Mac does not answer.");
  });

  it("tells a socket that the relay refused from one that ended after it opened", async () => {
    const refused = made();
    refused.socket.onclose?.();
    await expect(refused.opened).rejects.toThrow(REFUSED);
    const lost = made();
    lost.socket.onopen?.();
    lost.socket.onclose?.();
    expect(lost.ended()).toBe(LOST);
  });

  it("pings only while the socket is open", () => {
    const { socket, ping, close } = made();
    ping();
    expect(socket.sent).toEqual([]);
    socket.onopen?.();
    ping();
    close();
    ping();
    expect(socket.sent).toEqual(["ping"]);
  });
});
