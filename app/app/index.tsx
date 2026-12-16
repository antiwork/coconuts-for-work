import { FlashList } from "@shopify/flash-list";
import * as Crypto from "expo-crypto";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { AskField } from "@/components/ask-field";
import { Button } from "@/components/button";
import { GHOSTS, Ghost, TileView, type Opened } from "@/components/tile";
import { addSending, changeSending, dropSending, useSending } from "@/lib/asked";
import { columnsFor, tilesOf, type Tile } from "@/lib/bento";
import { ask } from "@/lib/company";
import { useCompany, useGlance } from "@/lib/queries";
import { useMac } from "@/lib/session";
import { TARGET, useColors } from "@/lib/theme";

type Cell = { id: string; tile?: Tile; height?: number };

const Bento = () => {
  const colors = useColors();
  const router = useRouter();
  const mac = useMac();
  const { width, fontScale } = useWindowDimensions();
  const company = useCompany();
  const glance = useGlance();
  const sending = useSending();
  const [pulled, setPulled] = useState(false);

  const columns = columnsFor(width, fontScale);
  const failed = glance.data === undefined && (company.isError || glance.isError || company.data === null);
  // The bento is on the screen and the last read of it failed: a red band at the very top says so, and the tiles
  // stay as they were.
  const lost = glance.data !== undefined && (glance.isError || company.isError);
  const agent = company.data?.agents[0];
  const cells: Cell[] = glance.data
    ? tilesOf(glance.data, sending).map((tile) => ({ id: tile.id, tile }))
    : failed
      ? []
      : GHOSTS;
  const refresh = async () => {
    setPulled(true);
    await Promise.all([company.refetch(), glance.refetch()]);
    setPulled(false);
  };
  const open = (opened: Opened) => {
    if (opened.kind === "session") {
      const { id, title, display = "", question = "" } = opened;
      router.push({ pathname: "/session/[id]", params: { id, title, display, question } });
    } else Linking.openURL(opened.url);
  };
  // A question is a tile at once. The Mac answers with its session, which takes the place of that tile, and the
  // grid then follows the session until the agent has answered.
  const send = async (id: string, question: string) => {
    if (!company.data || !agent) return;
    changeSending(id, { error: "" });
    try {
      await ask(mac, company.data.room, agent.id, question);
      await glance.refetch();
      dropSending(id);
    } catch (error) {
      changeSending(id, { error: error instanceof Error ? error.message : "Your Mac did not take the question." });
    }
  };
  const askNow = (question: string) => {
    if (!agent) return;
    const id = `sending:${Crypto.randomUUID()}`;
    addSending({ id, question, at: Date.now(), agent: agent.name, error: "" });
    send(id, question);
  };
  const again = (id: string) => {
    const one = sending.find((item) => item.id === id);
    if (one) send(id, one.question);
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.screen, { backgroundColor: colors.grouped }]}>
      <Stack.Screen
        options={{
          title: glance.data?.name || company.data?.name || "Coconuts",
          headerLargeTitle: true,
        }}
      />
      <FlashList
        key={columns}
        masonry
        numColumns={columns}
        data={cells}
        keyExtractor={(cell) => cell.id}
        renderItem={({ item, index }) => (
          <View style={styles.cell}>
            {item.tile ? (
              <TileView tile={item.tile} index={index} now={glance.dataUpdatedAt} open={open} again={again} />
            ) : (
              <Ghost height={item.height ?? 140} />
            )}
          </View>
        )}
        ListHeaderComponent={
          failed ? (
            <View style={styles.failed} testID="bento-failed">
              <Text accessibilityRole="header" style={[styles.failedTitle, { color: colors.text }]}>
                {company.data === null ? "This phone is in no company" : "Not connected to your Mac"}
              </Text>
              <Text style={[styles.failedBody, { color: colors.secondary }]}>
                {company.data === null
                  ? "Ask the person who runs Coconuts for your company to pair this phone again."
                  : (company.error ?? glance.error)?.message}
              </Text>
              <Button title="Try again" kind="tinted" onPress={refresh} testID="try-again" />
            </View>
          ) : lost ? (
            <Pressable
              accessibilityLabel="No connection to your Mac. Try again"
              accessibilityRole="button"
              onPress={refresh}
              style={[styles.lost, { backgroundColor: colors.destructive }]}
              testID="no-connection"
            >
              <Text style={styles.lostText}>No connection to your Mac</Text>
              <Text style={styles.lostText}>Try again</Text>
            </Pressable>
          ) : null
        }
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.grid}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        refreshing={pulled}
        onRefresh={refresh}
        testID="bento"
      />
      {agent ? <AskField agent={agent.name} ask={askNow} /> : null}
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1 },
  grid: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 16 },
  cell: { padding: 6 },
  lost: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: TARGET,
    marginHorizontal: 6,
    marginBottom: 6,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderCurve: "continuous",
  },
  lostText: { color: "#ffffff", fontSize: 15, lineHeight: 20, fontWeight: "600" },
  failed: { padding: 14, gap: 12, alignItems: "flex-start" },
  failedTitle: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  failedBody: { fontSize: 17, lineHeight: 22 },
});

export default Bento;
