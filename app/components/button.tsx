import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { TARGET, useColors } from "@/lib/theme";

export const Button = ({
  title,
  onPress,
  kind = "plain",
  disabled,
  testID,
}: {
  title: string;
  onPress: () => void;
  kind?: "filled" | "tinted" | "plain";
  disabled?: boolean;
  testID?: string;
}) => {
  const colors = useColors();
  const background = kind === "filled" ? colors.tint : kind === "tinted" ? colors.field : "transparent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      android_ripple={{ color: colors.separator }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: disabled ? 0.4 : pressed && Platform.OS !== "android" ? 0.6 : 1 },
      ]}
      testID={testID}
    >
      <Text style={[styles.title, { color: kind === "filled" ? "#ffffff" : colors.tint }]}>{title}</Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  button: {
    minHeight: TARGET + 6,
    borderRadius: 14,
    borderCurve: "continuous",
    paddingHorizontal: 20,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  title: { fontSize: 17, fontWeight: "600", textAlign: "center" },
});
