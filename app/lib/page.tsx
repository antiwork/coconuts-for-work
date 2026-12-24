import React from 'react';
import { Text, TurboModuleRegistry, View } from 'react-native';
import { sealed, type PageProps } from './page-html';
import { useTheme } from './theme';

// An app from before this module still gets updates over the air, and has no web view to load.
const Web = TurboModuleRegistry.get('RNCWebViewModule')
  ? (require('react-native-webview') as typeof import('react-native-webview')).WebView : null;

export function Page({ html, dark, title }: PageProps) {
  const t = useTheme();
  if (!Web) return <Text style={{ color: t.soft, fontSize: 15, padding: 14 }}>Update Coconuts to see this widget.</Text>;
  return (
    <View pointerEvents="none" style={{ flex: 1 }} accessible accessibilityLabel={title}>
      <Web source={{ html: sealed(html, dark) }} javaScriptEnabled={false} domStorageEnabled={false} incognito cacheEnabled={false}
        originWhitelist={['*']} onShouldStartLoadWithRequest={({ url }) => url === 'about:blank'} setSupportMultipleWindows={false}
        scrollEnabled={false} style={{ flex: 1, backgroundColor: 'transparent' }} />
    </View>
  );
}
