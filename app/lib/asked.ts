import { useSyncExternalStore } from "react";
import type { Sending } from "./bento";

// The questions on their way to the Mac. The service makes the session of a question and answers with it at once
// (`POST /v1/team/rooms/<company>/widgets`), so a question is here for a moment only, or until the person sends
// again a question that the Mac did not get.
let asked: Sending[] = [];
const listeners = new Set<() => void>();

const set = (next: Sending[]) => {
  asked = next;
  for (const listener of listeners) listener();
};

export const addSending = (one: Sending) => set([one, ...asked]);
export const changeSending = (id: string, change: Partial<Sending>) =>
  set(asked.map((one) => (one.id === id ? { ...one, ...change } : one)));
export const dropSending = (id: string) => set(asked.filter((one) => one.id !== id));
export const clearSending = () => set([]);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useSending = () =>
  useSyncExternalStore(
    subscribe,
    () => asked,
    () => asked,
  );
