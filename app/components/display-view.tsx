import { Linking, StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { useColors } from "@/lib/theme";

// What a session shows, whole: one HTML file that the Mac bakes, with its own look (kit/page.css, and the styles of
// the file after it). The file carries its policy (`default-src 'none'`, backend/coconut/page_index.py), and the view
// adds its own walls: no origin, no cookies or storage, no file access, and no navigation away from the document. A
// link to the web opens in the browser of the phone.
export const DisplayView = ({ html, title }: { html: string; title: string }) => {
  const colors = useColors();
  return (
    <WebView
      accessibilityLabel={title}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      allowsLinkPreview={false}
      cacheEnabled={false}
      contentInsetAdjustmentBehavior="automatic"
      domStorageEnabled={false}
      geolocationEnabled={false}
      incognito
      javaScriptCanOpenWindowsAutomatically={false}
      mediaPlaybackRequiresUserAction
      onShouldStartLoadWithRequest={(request) => {
        if (request.url === "about:blank" || request.url.startsWith("about:srcdoc")) return true;
        if (request.isTopFrame !== false && /^https:\/\//.test(request.url)) Linking.openURL(request.url);
        return false;
      }}
      originWhitelist={["about:*"]}
      setSupportMultipleWindows={false}
      sharedCookiesEnabled={false}
      source={{ html, baseUrl: "about:blank" }}
      style={[styles.display, { backgroundColor: colors.background }]}
      testID="display"
      thirdPartyCookiesEnabled={false}
    />
  );
};

const styles = StyleSheet.create({ display: { flex: 1 } });
