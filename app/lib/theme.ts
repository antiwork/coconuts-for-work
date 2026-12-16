import { Platform, PlatformColor, useColorScheme, type ColorValue } from "react-native";

type Colors = {
  background: ColorValue;
  grouped: ColorValue;
  row: ColorValue;
  text: ColorValue;
  secondary: ColorValue;
  separator: ColorValue;
  tint: ColorValue;
  destructive: ColorValue;
  field: ColorValue;
  good: ColorValue;
  violet: ColorValue;
  warm: ColorValue;
  accents: ColorValue[];
};

// The colors of the platform. On an iPhone they are the system's own, so they follow dark mode, more contrast and
// each later system. Android and the web have no such names for a grouped list, so they get two palettes.
const ios = (): Colors => ({
  background: PlatformColor("systemBackground"),
  grouped: PlatformColor("systemGroupedBackground"),
  row: PlatformColor("secondarySystemGroupedBackground"),
  text: PlatformColor("label"),
  secondary: PlatformColor("secondaryLabel"),
  separator: PlatformColor("separator"),
  tint: PlatformColor("systemBlue"),
  destructive: PlatformColor("systemRed"),
  field: PlatformColor("tertiarySystemFill"),
  good: PlatformColor("systemGreen"),
  violet: PlatformColor("systemPurple"),
  warm: PlatformColor("systemOrange"),
  accents: ["systemBlue", "systemOrange", "systemPurple", "systemTeal", "systemPink", "systemIndigo"].map((name) =>
    PlatformColor(name),
  ),
});

const light: Colors = {
  background: "#ffffff",
  grouped: "#f2f2f7",
  row: "#ffffff",
  text: "#111114",
  secondary: "#5c5c66",
  separator: "#d9d9df",
  tint: "#0a66d8",
  destructive: "#c5221f",
  field: "#e9e9ef",
  good: "#1e8e3e",
  violet: "#7b3fd1",
  warm: "#b25a00",
  accents: ["#0a66d8", "#c2620a", "#7b3fd1", "#0b7f8a", "#c2267a", "#4046c9"],
};

const dark: Colors = {
  background: "#000000",
  grouped: "#0e0e11",
  row: "#1c1c1f",
  text: "#f5f5f7",
  secondary: "#a2a2ad",
  separator: "#34343a",
  tint: "#6aa9ff",
  destructive: "#ff6b63",
  field: "#2a2a2f",
  good: "#5bd27a",
  violet: "#b592ff",
  warm: "#ffa64d",
  accents: ["#6aa9ff", "#ffa64d", "#b592ff", "#5fd3de", "#ff7ab8", "#8f94ff"],
};

const system = Platform.OS === "ios" ? ios() : light;

export const useColors = (): Colors => {
  const scheme = useColorScheme();
  if (Platform.OS === "ios") return system;
  return scheme === "dark" ? dark : light;
};

// The smallest target of a finger: 44 points on an iPhone, 48 on Android.
export const TARGET = Platform.OS === "android" ? 48 : 44;
