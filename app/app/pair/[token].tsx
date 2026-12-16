import { useLocalSearchParams } from "expo-router";
import { PairScreen } from "@/components/pair-screen";

// A pairing link of the Mac that the system opened: `coconut://pair/<token>`.
const PairLink = () => {
  const { token } = useLocalSearchParams<{ token: string }>();
  return <PairScreen link={`coconut://pair/${token}`} />;
};

export default PairLink;
