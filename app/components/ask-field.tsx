import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TARGET, useColors } from "@/lib/theme";

// The one way in: a field to ask the agent of the company. A question does not open a chat. It makes a tile on the
// grid at once (docs/expo.md, "The bento").
export const AskField = ({ agent, ask }: { agent: string; ask: (question: string) => void }) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [words, setWords] = useState("");
  const question = words.trim();
  const send = () => {
    if (!question) return;
    setWords("");
    ask(question);
  };
  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.grouped,
          borderTopColor: colors.separator,
          paddingBottom: Math.max(insets.bottom, 8),
        },
      ]}
    >
      <View style={[styles.field, { backgroundColor: colors.row, borderColor: colors.separator }]}>
        <TextInput
          accessibilityLabel={`Ask ${agent}`}
          multiline
          rows={1}
          onChangeText={setWords}
          onSubmitEditing={Platform.OS === "web" ? send : undefined}
          placeholder={`Ask ${agent}`}
          placeholderTextColor={colors.secondary}
          submitBehavior={Platform.OS === "web" ? "submit" : "newline"}
          style={[styles.input, { color: colors.text }]}
          testID="ask"
          value={words}
        />
        <Pressable
          accessibilityLabel="Ask"
          accessibilityRole="button"
          accessibilityState={{ disabled: !question }}
          disabled={!question}
          hitSlop={6}
          onPress={send}
          style={[styles.send, { backgroundColor: question ? colors.tint : colors.field }]}
          testID="ask-send"
        >
          <SymbolView
            name={{ ios: "arrow.up", android: "arrow_upward", web: "arrow_upward" }}
            size={18}
            weight="bold"
            tintColor={question ? "#ffffff" : colors.secondary}
            fallback={<Text style={styles.arrow}>↑</Text>}
          />
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  field: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
    minHeight: TARGET + 4,
    borderRadius: 24,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
  },
  input: { flex: 1, fontSize: 17, lineHeight: 22, maxHeight: 132, paddingVertical: 8, minHeight: TARGET - 6 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  arrow: { color: "#ffffff", fontSize: 18, fontWeight: "700" },
});
