import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, Platform, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/button";
import { onScanned } from "@/lib/scanned";
import { pairCommand, pairSentence } from "@/lib/rendezvous";
import { TARGET, useColors } from "@/lib/theme";
import { usePairing } from "@/lib/use-pairing";

const Step = ({ title, children }: { title: string; children: React.ReactNode }) => {
  const colors = useColors();
  return (
    <View style={styles.step}>
      <Text accessibilityRole="header" style={[styles.stepTitle, { color: colors.text }]}>
        {title}
      </Text>
      {children}
    </View>
  );
};

// The pairing of a phone, as the Exact app has it: the phone shows a code, and the person who runs the Mac answers it
// with `coconuts member pair`; or the Mac makes a link (`coconuts member invite`), which the person pastes, scans as
// a QR code, or opens (`link`).
export const PairScreen = ({ link }: { link?: string }) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { state, takeLink, newCode } = usePairing();
  const [draft, setDraft] = useState("");
  const [linkNote, setLinkNote] = useState("");
  const [copied, setCopied] = useState(false);
  const [permission] = useCameraPermissions();
  const opened = useRef("");

  const take = async (value: string) => {
    setLinkNote("");
    const note = await takeLink(value);
    setLinkNote(note);
    if (note && Platform.OS !== "web") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  };

  const taken = useEffectEvent(take);
  useEffect(() => onScanned(taken), []);
  useEffect(() => {
    if (!link || opened.current === link) return;
    opened.current = link;
    taken(link);
  }, [link]);

  const type = (value: string) => {
    setDraft(value);
    setLinkNote("");
    if (value.trim().toLowerCase().startsWith("coconut://pair/") && value.trim().length > 150) take(value);
  };

  const copy = async () => {
    await Clipboard.setStringAsync(pairSentence(state.code));
    if (Platform.OS !== "web") Haptics.selectionAsync();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const waiting = state.status === "waiting" || state.status === "making" || state.status === "pairing";
  const status =
    state.note || (state.status === "making" ? "Getting a code…" : state.code ? "Waiting for your Mac…" : "");
  const canScan = Platform.OS !== "web" && permission?.canAskAgain !== false;

  return (
    <View style={[styles.ground, { backgroundColor: colors.grouped }]} testID="pair">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.rows}
      >
        <Step title="Open Coconuts on your Mac">
          <Text style={[styles.body, { color: colors.secondary }]}>
            Start a chat with Coconut. To join your company, send the command to the person who runs its Mac.
          </Text>
        </Step>
        <Step title={state.code ? "Send this command" : "Pairing code"}>
          {state.code ? (
            <>
              <Text
                selectable
                accessibilityLabel={`The command that pairs this phone: ${pairCommand(state.code)}`}
                style={[styles.code, { color: colors.text, backgroundColor: colors.row }]}
                testID="pair-code"
              >
                {copied ? "Copied" : pairCommand(state.code)}
              </Text>
              <View style={styles.inline}>
                <Button
                  title="Share"
                  kind="tinted"
                  onPress={() => Share.share({ message: pairSentence(state.code) })}
                  testID="pair-share"
                />
                <Text style={[styles.footnote, { color: colors.secondary }]}>
                  Copy and Share give the whole sentence, with the code in it.
                </Text>
              </View>
            </>
          ) : null}
        </Step>
        <Step title="Or paste a link from your Mac">
          <TextInput
            accessibilityLabel="Pairing link from your Mac"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            value={draft}
            onChangeText={type}
            onSubmitEditing={() => take(draft)}
            placeholder="coconut://pair/…"
            placeholderTextColor={colors.secondary}
            returnKeyType="go"
            style={[styles.field, { color: colors.text, backgroundColor: colors.row }]}
            testID="pair-link"
          />
          {linkNote ? (
            <Text style={[styles.footnote, { color: colors.destructive }]} testID="pair-link-note">
              {linkNote}
            </Text>
          ) : null}
        </Step>
        {canScan ? (
          <Step title="Or scan the code from your Mac">
            <View style={styles.inline}>
              <Button title="Scan a code" kind="tinted" onPress={() => router.push("/scan")} testID="pair-scan" />
            </View>
          </Step>
        ) : null}
        <Step title="This phone connects">
          <View style={styles.inline} testID="pair-status">
            {waiting ? <ActivityIndicator accessibilityLabel="Waiting for your Mac" /> : null}
            <Text style={[styles.body, styles.grow, { color: colors.secondary }]} testID="pair-status-text">
              {status}
            </Text>
          </View>
        </Step>
      </ScrollView>
      <View style={[styles.actions, { paddingBottom: Math.max(insets.bottom, 8) + 8 }]}>
        {state.status === "failed" || state.status === "ended" ? (
          <Button title={state.code ? "New code" : "Try again"} kind="filled" onPress={newCode} testID="pair-new" />
        ) : (
          <Button title="Copy the sentence" kind="filled" disabled={!state.code} onPress={copy} testID="pair-copy" />
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  ground: { flex: 1 },
  rows: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24, gap: 24 },
  step: { gap: 6 },
  stepTitle: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 17, lineHeight: 22 },
  grow: { flex: 1 },
  footnote: { fontSize: 13, lineHeight: 18, flex: 1 },
  code: {
    fontSize: 17,
    lineHeight: 22,
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    minHeight: TARGET,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  field: {
    fontSize: 17,
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    minHeight: TARGET,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    borderCurve: "continuous",
  },
  inline: { flexDirection: "row", alignItems: "center", gap: 12 },
  actions: { paddingHorizontal: 20, paddingTop: 8 },
});
