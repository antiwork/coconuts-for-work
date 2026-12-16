import { useQuery } from "@tanstack/react-query";
import { anyWorking } from "./bento";
import { readCompany, readDisplay, readGlance } from "./company";
import { Unpaired } from "./mac";
import { useSession } from "./session";

// A Mac that says this phone is no longer paired ends the pairing: the app shows the pairing screen again.
const useRead = <T>(
  key: unknown[],
  read: () => Promise<T>,
  options: { enabled?: boolean; refetchInterval?: (data: T | undefined) => number } = {},
) => {
  const { mac, unpair } = useSession();
  return useQuery({
    queryKey: [mac?.pairing.deviceId, ...key],
    enabled: mac !== null && options.enabled !== false,
    refetchInterval: options.refetchInterval ? (query) => options.refetchInterval!(query.state.data) : false,
    queryFn: async () => {
      try {
        return await read();
      } catch (error) {
        if (error instanceof Unpaired) await unpair();
        throw error;
      }
    },
  });
};

export const useCompany = () => {
  const { mac } = useSession();
  return useRead(["company"], () => readCompany(mac!));
};

export const useDisplay = (key: string) => {
  const { mac } = useSession();
  return useRead(["display", key], () => readDisplay(mac!, key), { enabled: key !== "" });
};

// The bento of this member. The grid reads it again each 30 seconds while it shows, and each 3 seconds while a
// session works, so an answer comes by itself.
export const useGlance = () => {
  const { mac } = useSession();
  const company = useCompany();
  const room = company.data?.room;
  return useRead(["glance", room], () => readGlance(mac!, room!), {
    enabled: !!room,
    refetchInterval: (glance) => (glance && anyWorking(glance) ? 3000 : 30000),
  });
};
