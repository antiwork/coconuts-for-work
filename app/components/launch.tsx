import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/button";
import { useColors } from "@/lib/theme";

// Until the phone knows whether it is paired. A store that does not answer is not "unpaired": the screen says so and
// asks again, and it never shows the pairing screen to a paired phone.
export const Launch = ({ unread, retry }: { unread: boolean; retry: () => void }) => {
  const colors = useColors();
  return (
    <View style={[styles.ground, { backgroundColor: colors.background }]} testID="launch">
      {unread ? (
        <>
          <Text style={[styles.note, { color: colors.secondary }]}>
            Coconuts could not read whether this phone is paired. Unlock the phone, then try again.
          </Text>
          <Button title="Try again" kind="tinted" onPress={retry} />
        </>
      ) : (
        <ActivityIndicator accessibilityLabel="Opening Coconuts" />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  ground: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 16 },
  note: { fontSize: 17, lineHeight: 22, textAlign: "center" },
});
