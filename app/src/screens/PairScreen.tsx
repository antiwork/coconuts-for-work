import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';

import type { Box, Setup } from '../../../exact/tunnel.ts';
import { makeCode, pair, setupOfLink, waitForSetup, type Pairing } from '../mac';
import { colors, insets, mono, type } from '../theme';

const device = Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'phone' : 'browser';

// The pairing screen: a one-time code that the person sends to their harness (`coconuts member pair <code>`), or a
// pairing link of the Mac (`coconuts member invite`) pasted here. Either one gives the setup; then the phone pairs.
export function PairScreen({ notice, onPaired }: { notice: string; onPaired: (p: Pairing) => void }) {
  const c = colors(useColorScheme());
  const [box, setBox] = useState<Box | null>(null);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [pairing, setPairingWith] = useState('');
  const [copied, setCopied] = useState(false);
  const generation = useRef(0);

  const finish = useCallback(async (setup: Setup) => {
    setPairingWith(setup.name);
    setError('');
    try {
      onPaired(await pair(setup));
    } catch (e) {
      setPairingWith('');
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [onPaired]);

  const newCode = useCallback(async () => {
    const mine = ++generation.current;
    setBox(null);
    setError('');
    setCopied(false);
    try {
      const made = await makeCode();
      if (mine !== generation.current) return;
      setBox(made);
      const setup = await waitForSetup(made, () => mine !== generation.current);
      if (mine !== generation.current) return;
      if (setup) await finish(setup);
      else setError('This code ended. Make a new code.');
    } catch (e) {
      if (mine === generation.current) setError(e instanceof Error ? e.message : `This ${device} is not online. Check the connection, then make a new code.`);
    }
  }, [finish]);

  useEffect(() => {
    void newCode();
    return () => { generation.current += 1; };
  }, [newCode]);

  const useLink = async () => {
    try {
      const setup = setupOfLink(link);
      generation.current += 1;
      await finish(setup);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (pairing) {
    return (
      <View style={[styles.center, { backgroundColor: c.background }]}>
        <ActivityIndicator color={c.secondary} />
        <Text style={[styles.body, { color: c.secondary }]}>Pairing with {pairing}…</Text>
      </View>
    );
  }

  const noLink = link.trim() === '';
  return (
    <ScrollView contentContainerStyle={styles.page} style={{ backgroundColor: c.background }} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>Pair with your Mac</Text>
      <Text style={[styles.body, { color: c.secondary }]}>Send this code to your agent.</Text>
      {notice !== '' && <Text style={[styles.notice, { color: c.danger, backgroundColor: c.surface }]}>{notice}</Text>}

      <View style={[styles.card, { backgroundColor: c.surface }]}>
        <View style={styles.codeRow}>
          {box ? (
            <Text selectable style={[styles.code, { color: c.text }]} testID="pair-code">{box.code.match(/.{1,4}/g)?.join(' ')}</Text>
          ) : error !== '' ? (
            <Text style={[styles.body, { color: c.secondary }]}>No code</Text>
          ) : (
            <ActivityIndicator color={c.secondary} />
          )}
        </View>
        {box && (
          <>
            <View style={[styles.hairline, { backgroundColor: c.separator }]} />
            <View style={styles.commandRow}>
              <Text style={[styles.small, { color: c.secondary }]}>Or run this on your Mac</Text>
              <Text selectable style={[styles.command, { color: c.text }]}>coconuts member pair {box.code}</Text>
            </View>
          </>
        )}
      </View>

      <View style={styles.row}>
        <Pressable accessibilityRole="button" disabled={!box} onPress={() => { if (box) void Clipboard.setStringAsync(box.code).then(() => setCopied(true)); }}
          style={({ pressed }) => [styles.button, { backgroundColor: c.accent, opacity: !box ? 0.3 : pressed ? 0.7 : 1 }]}>
          <Text style={[styles.buttonText, { color: c.onAccent }]}>{copied ? 'Copied' : 'Copy code'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => void newCode()}
          style={({ pressed }) => [styles.button, { backgroundColor: c.surface, opacity: pressed ? 0.6 : 1 }]}>
          <Text style={[styles.buttonText, { color: c.text }]}>New code</Text>
        </Pressable>
      </View>
      {error !== '' && noLink && <Text style={[styles.small, styles.status, { color: c.danger }]} testID="pair-error">{error}</Text>}
      {box && (error === '' || !noLink) && <Text style={[styles.small, styles.status, { color: c.secondary }]}>Waiting for your Mac. The code works for 10 minutes.</Text>}

      <Text style={[styles.small, styles.sectionLabel, { color: c.secondary }]}>OR PASTE A PAIRING LINK</Text>
      <TextInput value={link} onChangeText={setLink} placeholder="coconut://pair/…" placeholderTextColor={c.secondary}
        autoCapitalize="none" autoCorrect={false} testID="pair-link" returnKeyType="go"
        style={[styles.input, { color: c.text, backgroundColor: c.surface }]} onSubmitEditing={() => void useLink()} />
      <Pressable accessibilityRole="button" disabled={noLink} onPress={() => void useLink()}
        style={({ pressed }) => [styles.button, styles.wide, { backgroundColor: c.accent, opacity: noLink ? 0.3 : pressed ? 0.7 : 1 }]}>
        <Text style={[styles.buttonText, { color: c.onAccent }]}>Pair</Text>
      </Pressable>
      {error !== '' && !noLink && <Text style={[styles.small, styles.status, { color: c.danger }]} testID="pair-error">{error}</Text>}
    </ScrollView>
  );
}

// The code is 26 letters in groups of 4. At 22pt a fixed-width letter is 13.2 wide, so 284 holds four groups (19
// letters) and not five (24): the code breaks after the fourth group on every screen, never in the middle of a row.
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  page: { paddingHorizontal: 20, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16, gap: 12, maxWidth: 520, width: '100%', alignSelf: 'center' },
  title: { ...type.largeTitle },
  body: { ...type.body },
  small: { ...type.footnote },
  notice: { ...type.subhead, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, overflow: 'hidden' },
  card: { borderRadius: 14, marginTop: 8, overflow: 'hidden' },
  codeRow: { minHeight: 104, paddingVertical: 22, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  code: { fontFamily: mono, fontSize: 22, lineHeight: 32, fontWeight: '500', maxWidth: 284 },
  hairline: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  commandRow: { paddingVertical: 12, paddingHorizontal: 16, gap: 4 },
  command: { fontFamily: mono, fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', gap: 10 },
  button: { borderRadius: 12, minHeight: 50, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', flexGrow: 1, flexBasis: 0 },
  wide: { flexGrow: 0, flexBasis: 'auto', alignSelf: 'stretch' },
  buttonText: { fontSize: 17, fontWeight: '600' },
  status: { paddingHorizontal: 4 },
  sectionLabel: { marginTop: 24, paddingHorizontal: 4, letterSpacing: 0.2 },
  input: { borderRadius: 12, minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, fontSize: 17 },
});
