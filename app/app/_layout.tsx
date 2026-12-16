import "@/lib/polyfill";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { useColorScheme } from "react-native";
import { Launch } from "@/components/launch";
import { SessionProvider, useSession } from "@/lib/session";

const Screens = () => {
  const session = useSession();
  if (session.status === "loading" || session.status === "unread") {
    return <Launch unread={session.status === "unread"} retry={session.retry} />;
  }
  const paired = session.status === "paired";
  return (
    <Stack>
      <Stack.Protected guard={paired} redirectTo={{ name: "pair/index" }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="session/[id]" />
      </Stack.Protected>
      <Stack.Protected guard={!paired} redirectTo={{ name: "index" }}>
        <Stack.Screen name="pair/index" options={{ title: "Pair with your Mac", headerLargeTitle: true }} />
        <Stack.Screen name="pair/[token]" options={{ title: "Pair with your Mac", headerLargeTitle: true }} />
        <Stack.Screen name="scan" options={{ title: "Scan a code", presentation: "modal" }} />
      </Stack.Protected>
    </Stack>
  );
};

const RootLayout = () => {
  const scheme = useColorScheme();
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30000 } } }));
  return (
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <ThemeProvider value={scheme === "dark" ? DarkTheme : DefaultTheme}>
          <StatusBar style="auto" />
          <Screens />
        </ThemeProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
};

export default RootLayout;
