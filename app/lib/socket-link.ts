import type { Link } from "./core";

export const RELAY_ERRORS: Record<string, string> = {
  mac_offline: "Your Mac does not answer. Check that it is awake.",
  host_reconnected: "Your Mac connected again.",
  revoked: "This phone is no longer paired with your Mac.",
  closed: "Your Mac closed the connection.",
};
export const LOST = "The connection to your Mac ended.";
export const REFUSED = "Coconuts could not connect to your Mac.";

type Waiter = {
  resolve: (bytes: Uint8Array) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type SocketLink = {
  link: Link;
  opened: Promise<void>;
  ended: () => string;
  ping: () => void;
  close: () => void;
};

// One socket of the relay as the `Link` of the tunnel: the binary messages in their order, and why the socket ended.
export const socketLink = (socket: WebSocket): SocketLink => {
  const queue: Uint8Array[] = [];
  const waiters: Waiter[] = [];
  let isOpen = false;
  let ended = "";
  let settle: { resolve: () => void; reject: (error: Error) => void } | null = null;
  const opened = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject };
  });
  opened.catch(() => undefined);

  const end = (why: string) => {
    if (ended !== "") return;
    ended = why;
    settle?.reject(new Error(why));
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(why));
    }
    try {
      socket.close();
    } catch {
      return;
    }
  };

  socket.binaryType = "arraybuffer";
  socket.onopen = () => {
    isOpen = true;
    settle?.resolve();
  };
  socket.onmessage = (event) => {
    if (typeof event.data === "string") {
      try {
        const said = JSON.parse(event.data) as { type?: string; code?: string };
        if (said.type === "error") end(RELAY_ERRORS[said.code ?? ""] ?? LOST);
      } catch {
        return;
      }
      return;
    }
    const bytes = new Uint8Array(event.data as ArrayBuffer);
    const waiter = waiters.shift();
    if (!waiter) {
      queue.push(bytes);
      return;
    }
    clearTimeout(waiter.timer);
    waiter.resolve(bytes);
  };
  socket.onclose = () => end(isOpen ? LOST : REFUSED);
  socket.onerror = () => end(isOpen ? LOST : REFUSED);

  const link: Link = {
    send: (bytes) => socket.send(bytes),
    next: (patience) => {
      const queued = queue.shift();
      if (queued) return Promise.resolve(queued);
      if (ended !== "") return Promise.reject(new Error(ended));
      return new Promise<Uint8Array>((resolve, reject) => {
        const waiter: Waiter = {
          resolve,
          reject,
          timer: setTimeout(() => {
            const at = waiters.indexOf(waiter);
            if (at >= 0) waiters.splice(at, 1);
            reject(new Error("Your Mac did not answer in time."));
          }, patience),
        };
        waiters.push(waiter);
      });
    },
    unread: (bytes) => {
      queue.unshift(bytes);
    },
    open: () => ended === "",
    pause: () => Promise.resolve(),
  };
  const ping = () => {
    if (ended === "" && isOpen) socket.send("ping");
  };
  return { link, opened, ended: () => ended, ping, close: () => end(LOST) };
};
