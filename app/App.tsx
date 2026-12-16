import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View, useColorScheme } from 'react-native';

import { loadPairing, type Pairing } from './src/mac';
import { ChatsScreen } from './src/screens/ChatsScreen';
import { PairScreen } from './src/screens/PairScreen';
import { colors } from './src/theme';

// Before a pairing the app shows only the pairing screen; after it, the chats of the Mac, live.
export default function App() {
  const scheme = useColorScheme();
  const c = colors(scheme);
  const [pairing, setPairing] = useState<Pairing | null | undefined>(undefined);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void loadPairing().then(setPairing);
  }, []);

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {pairing === undefined ? (
        <ActivityIndicator style={styles.root} color={c.secondary} />
      ) : pairing === null ? (
        <PairScreen notice={notice} onPaired={(p) => { setNotice(''); setPairing(p); }} />
      ) : (
        <ChatsScreen pairing={pairing} onUnpaired={(why) => { setNotice(why); setPairing(null); }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
