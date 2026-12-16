import * as Device from "expo-device";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { RELAY } from "./config";
import type { Setup } from "./core";
import { pairWith } from "./mac";
import { dropBox, makeBox, waitForSetup } from "./rendezvous";
import { useSession } from "./session";
import { readSetup } from "./setup";

export type PairingState = {
  code: string;
  // `making`: asking the relay for a box. `waiting`: the code shows. `pairing`: a setup came. `ended`: the code ended.
  status: "making" | "waiting" | "pairing" | "ended" | "failed";
  note: string;
};

const deviceName = () => `Coconuts on ${Device.modelName ?? (Platform.OS === "web" ? "the web" : Platform.OS)}`;

// The pairing of this phone: a code that the Mac answers, or a link of the Mac (pasted, scanned or opened).
export const usePairing = () => {
  const { paired } = useSession();
  const [state, setState] = useState<PairingState>({ code: "", status: "making", note: "" });
  const [round, setRound] = useState(0);
  const busy = useRef(false);

  const finish = useCallback(
    async (setup: Setup): Promise<string> => {
      if (busy.current) return "";
      busy.current = true;
      setState((now) => ({ ...now, status: "pairing", note: `Pairing with ${setup.name}…` }));
      try {
        await paired(await pairWith(RELAY, setup, deviceName()));
        return "";
      } catch (error) {
        const note = error instanceof Error ? error.message : "Coconuts could not pair.";
        setState((now) => ({ ...now, status: "failed", note }));
        return note;
      } finally {
        busy.current = false;
      }
    },
    [paired],
  );

  useEffect(() => {
    let live = true;
    let made: Awaited<ReturnType<typeof makeBox>>["box"] = null;
    const run = async () => {
      setState({ code: "", status: "making", note: "" });
      const got = await makeBox(RELAY);
      if (!live) return;
      if (!got.box) {
        setState({ code: "", status: "failed", note: got.error });
        return;
      }
      made = got.box;
      setState({ code: got.box.code, status: "waiting", note: "" });
      while (live) {
        const waited = await waitForSetup(RELAY, got.box, Date.now);
        if (!live) return;
        if (waited.status === "waiting") continue;
        made = null;
        if (waited.status === "ready") await finish(waited.setup);
        else if (waited.status === "error") setState((now) => ({ ...now, status: "failed", note: waited.error }));
        else setState((now) => ({ ...now, status: "ended", note: "This code ended." }));
        return;
      }
    };
    run();
    return () => {
      live = false;
      if (made) dropBox(RELAY, made);
    };
  }, [round, finish]);

  // A link of the Mac. The answer is why the phone did not take it, or "".
  const takeLink = useCallback(
    (link: string): Promise<string> => {
      const read = readSetup(link, RELAY, Date.now());
      return read.setup ? finish(read.setup) : Promise.resolve(read.error);
    },
    [finish],
  );

  return { state, takeLink, newCode: () => setRound((count) => count + 1) };
};
