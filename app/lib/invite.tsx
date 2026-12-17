import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useState } from 'react';
import { Image, Linking, Platform, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { connectCommand, inviteOf, type Mac } from './mac';
import { pair } from './store';
import { useTheme } from './theme';

export const CONNECT = 'Connect Claude Code or Codex';
const iphone = process.env.EXPO_PUBLIC_COCONUTS_IPHONE;
const web = Platform.OS === 'web';
const here = () => web && location.hash.startsWith('#invite/') ? location.href : '';

export function useInvite() {
  const [url, set] = useState(here);
  useEffect(() => {
    if (!web) return;
    const read = () => {
      const link = here();
      if (!link) return;
      set(link);
      history.replaceState(history.state, '', location.pathname);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return { url, close: () => set('') };
}

function Button({ text, onPress, secondary, disabled }: { text: string; onPress: () => void; secondary?: boolean; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => ({
      flexGrow: 1, borderRadius: 16, paddingVertical: 13, paddingHorizontal: 12, alignItems: 'center',
      backgroundColor: secondary ? t.ground : t.mine, opacity: pressed || disabled ? 0.65 : 1,
    })}>
      <Text style={{ color: secondary ? t.ink : t.onMine, fontWeight: '600', fontSize: secondary ? 15 : 16 }}>{text}</Text>
    </Pressable>
  );
}

function useExpired(expires: number) {
  const [expired, set] = useState(() => Date.now() >= expires * 1000);
  useEffect(() => {
    const timer = setTimeout(() => set(true), Math.max(0, expires * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  return expired;
}

export function Command({ link, expires, renew }: { link: string; expires: number; renew?: () => void }) {
  const t = useTheme();
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState('');
  const command = connectCommand(link);
  const expired = useExpired(expires);
  if (!command) return <Text style={{ color: t.bad }}>Check the company’s app address.</Text>;
  if (expired) return renew ? <Button text="Get a new command" onPress={renew} /> :
    <Text style={{ color: t.bad }}>This command expired. Get a new one from the app.</Text>;
  const until = new Date(expires * 1000);
  const copy = async () => {
    const ok = await Clipboard.setStringAsync(command, { ios: { expiresAt: until } }).catch(() => false);
    setCopied(ok);
    setNote(ok ? '' : 'Select the command and copy it.');
  };
  const share = () => Share.share({ message: command }).catch((error) => {
    if (error.name !== 'AbortError') setNote('Copy the command to send it to your computer.');
  });
  return (
    <View style={{ gap: 12 }}>
      <Text style={{ color: t.soft, fontSize: 16, lineHeight: 22 }}>Run this in Terminal on your computer to create and refresh widgets. You’ll need Node.js 22 or newer.</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={expanded ? 'Collapse command' : 'Show full command'}
        style={{ backgroundColor: t.ground, borderRadius: 14, padding: 14 }} onPress={() => setExpanded(!expanded)}>
        <Text testID="connect-command" numberOfLines={expanded ? undefined : 3} selectable style={{
          color: t.ink, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13, lineHeight: 19,
          ...(web && { wordBreak: 'break-all' }),
        }}>{command}</Text>
      </Pressable>
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <Button text={copied ? 'Copied' : 'Copy command'} onPress={copy} />
        {(!web || typeof navigator.share === 'function') && <Button text="Share" onPress={share} secondary />}
      </View>
      <Text accessibilityLiveRegion="polite" style={{ color: t.soft, fontSize: 14, textAlign: 'center' }}>
        {note || `One use · Expires at ${until.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
      </Text>
    </View>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 18, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: t.ground }}>
          <Text style={{ color: t.ink, fontWeight: '600', fontSize: 16 }}>{number}</Text>
        </View>
        <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 18, letterSpacing: -0.4, fontWeight: '700', flex: 1 }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

export function Invite({ url, mac, onMac, onClose }: { url: string; mac: Mac | null; onMac: (mac: Mac) => void; onClose: () => void }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invite = inviteOf(url);
  const expired = useExpired(invite?.setup.expires ?? 0);
  const mobile = /iPhone|iPad|Android/.test(navigator.userAgent);
  const join = async () => {
    if (!invite || busy) return;
    setBusy(true);
    try {
      onMac(await pair(invite.setup, 'Coconuts on the web'));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The Mac is not reachable.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView style={{ backgroundColor: t.ground }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 16 }}>
      <View style={{ width: '100%', maxWidth: 488, alignSelf: 'center', gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 }}>
          <Image source={require('../assets/icon.png')} style={{ width: 38, height: 38, borderRadius: 11 }} />
          <Text style={{ color: t.ink, fontSize: 20, fontWeight: '700' }}>Coconuts for Work</Text>
        </View>
        {invite ? <>
          <Step number={1} title="Get the app">
            <Text style={{ color: t.soft, fontSize: 16, lineHeight: 22 }}>{mac ? 'This browser is paired.' : 'View and arrange widgets on your bento.'}</Text>
            {mac ? <Button text="Open my bento" onPress={onClose} /> : expired ? (
              <Text style={{ color: t.bad }}>This invite expired. Ask for a new one.</Text>
            ) : <>
              {mobile && <Button text="Open in Coconuts" onPress={() => location.assign(invite.phone)} />}
              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                {iphone && /iPhone|iPad/.test(navigator.userAgent) && <Button text="Get for iPhone" onPress={() => Linking.openURL(iphone)} secondary />}
                <Button text={busy ? 'Pairing…' : 'Pair this browser'} onPress={join} disabled={busy} secondary={mobile} />
              </View>
              {error !== '' && <Text style={{ color: t.bad }}>{error}</Text>}
            </>}
          </Step>
          <Step number={2} title={CONNECT}>
            <Command link={invite.link} expires={invite.expires} />
          </Step>
        </> : <>
          <Text style={{ color: t.ink, textAlign: 'center' }}>This invite is invalid. Ask for a new one.</Text>
          <Button text="Open Coconuts" onPress={onClose} />
        </>}
      </View>
    </ScrollView>
  );
}
