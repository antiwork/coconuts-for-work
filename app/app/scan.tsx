import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/button";
import { scanned } from "@/lib/scanned";
import { useColors } from "@/lib/theme";

// "Scan a code": the back camera reads the QR code that the Mac prints (`coconuts member invite`). A pairing link goes
// the way of a pasted one; any other code says why it does not.
const Scan = () => {
  const colors = useColors();
  const router = useRouter();
  const [permission, request] = useCameraPermissions();
  const [miss, setMiss] = useState("");
  const found = useRef(false);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) request();
  }, [permission, request]);

  const read = (value: string) => {
    if (found.current) return;
    if (!value.trim().toLowerCase().startsWith("coconut://pair/")) {
      setMiss("This code is not a pairing link. Show the QR code that your Mac prints.");
      return;
    }
    found.current = true;
    router.back();
    scanned(value.trim());
  };

  if (!permission?.granted) {
    return (
      <View style={[styles.ground, styles.centered, { backgroundColor: colors.background }]}>
        <Text style={[styles.note, { color: colors.secondary }]}>
          {permission && !permission.canAskAgain
            ? "Coconuts may not use the camera. Allow it in Settings, or paste the link from your Mac."
            : "Coconuts asks for the camera to read the pairing code from your Mac."}
        </Text>
        {permission && !permission.canAskAgain ? (
          <Button title="Open Settings" kind="tinted" onPress={() => Linking.openSettings()} />
        ) : null}
      </View>
    );
  }
  return (
    <View style={styles.ground}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }) => read(data)}
      />
      {miss ? (
        <Text style={styles.miss} testID="scan-miss">
          {miss}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  ground: { flex: 1, backgroundColor: "#000000" },
  centered: { alignItems: "center", justifyContent: "center", padding: 32, gap: 16 },
  note: { fontSize: 17, lineHeight: 22, textAlign: "center" },
  miss: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 40,
    padding: 14,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "rgba(0,0,0,0.7)",
    color: "#ffffff",
    fontSize: 15,
    lineHeight: 20,
    textAlign: "center",
  },
});

export default Scan;
