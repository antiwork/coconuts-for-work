import { clearSending } from "./asked";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RELAY } from "./config";
import { Mac, type Pairing } from "./mac";
import { forgetPairing, loadPairing, savePairing } from "./pairing-store";

type Session = { status: "loading" | "unread" | "unpaired"; mac: null } | { status: "paired"; mac: Mac };

type SessionContext = Session & {
  paired: (pairing: Pairing) => Promise<void>;
  unpair: () => Promise<void>;
  retry: () => void;
};

const Context = createContext<SessionContext | null>(null);

export const useSession = (): SessionContext => {
  const session = use(Context);
  if (!session) throw new Error("useSession needs a SessionProvider.");
  return session;
};

export const useMac = (): Mac => {
  const session = useSession();
  if (!session.mac) throw new Error("This screen needs a paired phone.");
  return session.mac;
};

export const SessionProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session>({ status: "loading", mac: null });
  const [reads, setReads] = useState(0);
  const current = useRef<Mac | null>(null);
  const queries = useQueryClient();

  const adopt = useCallback((pairing: Pairing | null) => {
    current.current?.close();
    current.current = pairing ? new Mac(RELAY, pairing) : null;
    setSession(current.current ? { status: "paired", mac: current.current } : { status: "unpaired", mac: null });
  }, []);

  useEffect(() => {
    let live = true;
    loadPairing().then(
      (pairing) => live && adopt(pairing),
      () => live && setSession({ status: "unread", mac: null }),
    );
    return () => {
      live = false;
    };
  }, [reads, adopt]);

  useEffect(() => () => current.current?.close(), []);

  const value = useMemo<SessionContext>(
    () => ({
      ...session,
      paired: async (pairing) => {
        await savePairing(pairing);
        queries.clear();
        adopt(pairing);
      },
      unpair: async () => {
        await forgetPairing();
        clearSending();
        queries.clear();
        adopt(null);
      },
      retry: () => setReads((count) => count + 1),
    }),
    [session, queries, adopt],
  );

  return <Context value={value}>{children}</Context>;
};
