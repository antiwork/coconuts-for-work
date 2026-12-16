import { Stack, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/button";
import { DisplayView } from "@/components/display-view";
import { useDisplay } from "@/lib/queries";
import { useColors } from "@/lib/theme";

// A session, opened from its tile. A tile and this screen are two views of the one session (VISION.md, "What is
// decided", 3). This build shows what the session shows, whole. The turns of the person and the agent are the next
// step of the move to Expo (docs/expo.md), and this screen is where they come.
const Session = () => {
  const colors = useColors();
  const {
    title,
    display = "",
    question,
  } = useLocalSearchParams<{
    id: string;
    title?: string;
    display?: string;
    question?: string;
  }>();
  const shown = useDisplay(display);
  const name = (display && shown.data?.title) || title || "Session";
  const note = !display
    ? {
        title: question || name,
        body: `${question ? "Your Mac has this question. " : ""}The turns of a session are not in this build of the app yet. They come with the next step of the move to Expo.`,
        again: false,
      }
    : shown.isError
      ? { title: `${name} did not open`, body: shown.error.message, again: true }
      : shown.data?.html === null
        ? { title: `${name} has nothing to show yet`, body: "Ask your agent to fill it.", again: true }
        : null;
  return (
    <>
      <Stack.Screen options={{ title: name }} />
      {display && shown.isPending ? (
        <View style={[styles.centered, { backgroundColor: colors.background }]}>
          <ActivityIndicator accessibilityLabel={`Opening ${name}`} />
        </View>
      ) : note ? (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: colors.background }}
          contentContainerStyle={styles.note}
          testID="session-note"
        >
          <Text accessibilityRole="header" style={[styles.noteTitle, { color: colors.text }]}>
            {note.title}
          </Text>
          <Text style={[styles.noteBody, { color: colors.secondary }]}>{note.body}</Text>
          {note.again ? <Button title="Try again" kind="tinted" onPress={() => shown.refetch()} /> : null}
        </ScrollView>
      ) : (
        <DisplayView html={shown.data?.html ?? ""} title={name} />
      )}
    </>
  );
};

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  note: { padding: 24, gap: 12, alignItems: "flex-start" },
  noteTitle: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  noteBody: { fontSize: 17, lineHeight: 22 },
});

export default Session;
