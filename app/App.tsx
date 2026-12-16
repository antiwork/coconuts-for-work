import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ago, dollars, loadBento, loadMessages, say, type Bento, type Message, type Session, type Tile } from './lib/data';
import { RELAY, Unpaired, forget, pair, pairingCode, savedMac, setupOfBox, setupOfLink, type Mac } from './lib/mac';
import { useTheme, type Theme } from './lib/theme';
import type { Box, Setup } from './lib/tunnel';
import { build, useUpdates } from './lib/updates';

const failureOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function Pair({ onMac }: { onMac: (mac: Mac) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [box, setBox] = useState<Box | null>(null);
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [round, setRound] = useState(0);

  const finish = useCallback(async (setup: Setup) => {
    setNote(`Pairing with ${setup.name}…`);
    try {
      onMac(await pair(setup, `Coconuts on ${Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'the web'}`));
    } catch (error) {
      setNote(failureOf(error));
    }
  }, [onMac]);

  useEffect(() => {
    let going = true;
    setBox(null);
    (async () => {
      try {
        const made = await pairingCode();
        if (!going) return;
        setBox(made);
        setNote('');
        const setup = await setupOfBox(made, () => going);
        if (!going) return;
        if (setup) await finish(setup);
        else setRound((n) => n + 1);
      } catch (error) {
        if (going) setNote(failureOf(error));
      }
    })();
    return () => {
      going = false;
    };
  }, [round, finish]);

  const pasted = (value: string): void => {
    setLink(value);
    const setup = setupOfLink(value);
    if (setup) finish(setup);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.ground }} contentContainerStyle={{ padding: 28, paddingTop: insets.top + 56, gap: 18 }} keyboardShouldPersistTaps="handled">
      <Text style={{ color: t.ink, fontSize: 34, fontWeight: '700' }}>Coconuts</Text>
      <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>Pair this phone with the Mac of your company. On that Mac, run:</Text>
      <View style={{ backgroundColor: t.card, borderRadius: 22, padding: 20, gap: 10 }}>
        {box ? (
          <Text selectable testID="pair-code" style={{ color: t.ink, fontSize: 17, lineHeight: 26, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}>
            coconuts member pair {box.code} &lt;your name&gt;
          </Text>
        ) : <ActivityIndicator />}
      </View>
      {note !== '' && <Text style={{ color: t.soft, fontSize: 15 }}>{note}</Text>}
      {note !== '' && box === null && (
        <Pressable onPress={() => setRound((n) => n + 1)}><Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Try again</Text></Pressable>
      )}
      <TextInput
        value={link} onChangeText={pasted} placeholder="Or paste a pairing link" placeholderTextColor={t.soft} autoCapitalize="none" autoCorrect={false}
        style={{ backgroundColor: t.card, color: t.ink, borderRadius: 22, padding: 18, fontSize: 17 }}
      />
      <Text style={{ color: t.soft, fontSize: 12 }}>{build()}</Text>
    </ScrollView>
  );
}

const toneOf = (t: Theme, tone?: string): string => (tone === 'good' ? t.good : tone === 'bad' ? t.bad : t.ink);

function Tiles({ tiles, whole }: { tiles: Tile[]; whole: boolean }) {
  const t = useTheme();
  const numbers = tiles.filter((tile) => tile.kind !== 'list');
  const lists = tiles.filter((tile) => tile.kind === 'list' && (whole || (tile.rows ?? []).length > 0));
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 }}>
        {(whole ? numbers : numbers.slice(0, 4)).map((tile, i) => (
          <View key={tile.id} style={{ width: tile.kind === 'hero' && i === 0 ? '100%' : '50%', paddingRight: 8 }}>
            <Text style={{ color: toneOf(t, tile.tone), fontSize: tile.kind === 'hero' ? 34 : 24, fontWeight: '700' }}>
              {tile.value ?? '—'}<Text style={{ fontSize: 14, fontWeight: '500', color: t.soft }}>{tile.unit ? ` ${tile.unit}` : ''}</Text>
            </Text>
            <Text numberOfLines={2} style={{ color: t.soft, fontSize: 13 }}>{tile.label}</Text>
            {tile.delta && <Text style={{ color: tile.delta.rise ? t.good : t.bad, fontSize: 13 }}>{tile.delta.up ? '↑' : '↓'} {tile.delta.text}</Text>}
          </View>
        ))}
      </View>
      {(whole ? lists : lists.slice(0, 1)).map((tile) => (
        <View key={tile.id} style={{ gap: 6 }}>
          <Text style={{ color: t.soft, fontSize: 13, fontWeight: '600' }}>{tile.label}{tile.count ? ` · ${tile.count}` : ''}</Text>
          {(tile.rows ?? []).length === 0 && <Text style={{ color: t.soft, fontSize: 15 }}>{tile.empty ?? 'Nothing yet'}</Text>}
          {(tile.rows ?? []).slice(0, whole ? 12 : 3).map((row, i) => (
            <Text key={i} numberOfLines={whole ? 3 : 1} style={{ color: row.urgent ? t.bad : t.ink, fontSize: 15 }}>
              {row.title}<Text style={{ color: t.soft }}>{row.detail ? `  ${row.detail}` : ''}</Text>
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

function Widget({ session, onOpen }: { session: Session; onOpen: () => void }) {
  const t = useTheme();
  const answered = session.body !== '' || session.tiles.length > 0;
  const foot = [session.working ? 'Working…' : '', dollars(session.cost), ago(session.at)].filter((part) => part !== '').join(' · ');
  return (
    <Pressable
      testID={`widget-${session.id}`} onPress={onOpen} disabled={session.kind === 'private'}
      style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 24, padding: 18, gap: 10, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {session.unread > 0 && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.ink }} />}
        <Text numberOfLines={answered ? 2 : 5} style={{ flex: 1, color: answered ? t.soft : t.ink, fontSize: answered ? 13 : 17, fontWeight: '600', lineHeight: answered ? 17 : 22 }}>{session.title}</Text>
      </View>
      {session.tiles.length > 0 && <Tiles tiles={session.tiles} whole={false} />}
      {session.body !== '' && <Text numberOfLines={8} style={{ color: t.ink, fontSize: session.kind === 'priority' ? 20 : 16, fontWeight: session.kind === 'priority' ? '700' : '400', lineHeight: session.kind === 'priority' ? 25 : 22 }}>{session.body}</Text>}
      {foot !== '' && <Text style={{ color: t.soft, fontSize: 12 }}>{foot}</Text>}
    </Pressable>
  );
}

const weight = (session: Session): number => 3 + Math.min(7, Math.ceil(session.body.length / 22)) + Math.ceil(session.title.length / 20);

function Grid({ sessions, onOpen }: { sessions: Session[]; onOpen: (session: Session) => void }) {
  const blocks: (Session | [Session[], Session[]])[] = [];
  for (const session of sessions) {
    if (session.kind === 'display' || session.kind === 'priority') {
      blocks.push(session);
      continue;
    }
    let last = blocks[blocks.length - 1];
    if (!Array.isArray(last)) {
      last = [[], []];
      blocks.push(last);
    }
    const sum = (column: Session[]): number => column.reduce((n, s) => n + weight(s), 0);
    last[sum(last[0]) <= sum(last[1]) + 2 ? 0 : 1].push(session);
  }
  return (
    <View style={{ gap: 12 }}>
      {blocks.map((block, i) => (Array.isArray(block) ? (
        <View key={i} style={{ flexDirection: 'row', gap: 12 }}>
          {block.map((column, c) => (
            <View key={c} style={{ flex: 1, gap: 12, marginTop: c === 1 && column.length > 0 ? 26 : 0 }}>
              {column.map((session) => <Widget key={session.id} session={session} onOpen={() => onOpen(session)} />)}
            </View>
          ))}
        </View>
      ) : <Widget key={block.id} session={block} onOpen={() => onOpen(block)} />))}
    </View>
  );
}

function Ask({ placeholder, onSend, bottom }: { placeholder: string; onSend: (words: string) => Promise<void>; bottom: number }) {
  const t = useTheme();
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (): Promise<void> => {
    const said = words.trim();
    if (said === '' || busy) return;
    setBusy(true);
    try {
      await onSend(said);
      setWords('');
    } catch (error) {
      Alert.alert('Not sent', failureOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: bottom + 8, backgroundColor: t.ground }}>
      <TextInput
        testID="ask" value={words} onChangeText={setWords} placeholder={placeholder} placeholderTextColor={t.soft} multiline rows={1} onSubmitEditing={Platform.OS === 'web' ? send : undefined}
        style={{ flex: 1, maxHeight: 140, backgroundColor: t.card, color: t.ink, borderRadius: 22, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, fontSize: 17 }}
      />
      <Pressable testID="ask-send" onPress={send} disabled={words.trim() === '' || busy} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: words.trim() === '' ? t.faint : t.mine, alignItems: 'center', justifyContent: 'center' }}>
        {busy ? <ActivityIndicator color={t.onMine} /> : <Text style={{ color: words.trim() === '' ? t.soft : t.onMine, fontSize: 22, fontWeight: '700', marginTop: -2 }}>↑</Text>}
      </Pressable>
    </View>
  );
}

function Chat({ mac, bento, session, change, onClose }: { mac: Mac; bento: Bento; session: Session; change: number; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [thread, setThread] = useState(session.thread);
  const [messages, setMessages] = useState<Message[] | null>(session.thread === null ? [] : null);
  const [cost, setCost] = useState(session.cost);
  const [working, setWorking] = useState(session.working);
  const [failure, setFailure] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (thread === null) return;
    let going = true;
    const read = (): void => {
      loadMessages(mac, bento, thread).then((found) => {
        if (!going) return;
        setMessages(found.messages);
        setCost(found.cost);
        setWorking(found.working);
        setFailure('');
      }).catch((error) => going && setFailure(failureOf(error)));
    };
    read();
    const timer = setInterval(read, 4000);
    return () => {
      going = false;
      clearInterval(timer);
    };
  }, [mac, bento, thread, change]);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.ground }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: Platform.OS === 'ios' ? 18 : insets.top + 12, paddingBottom: 10 }}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>{session.title}</Text>
          <Text style={{ color: t.soft, fontSize: 13 }}>{[bento.agent?.name ?? '', dollars(cost)].filter((part) => part !== '').join(' · ')}</Text>
        </View>
        <Pressable testID="chat-close" onPress={onClose} hitSlop={12} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.faint, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.soft, fontSize: 16, fontWeight: '700' }}>✕</Text>
        </Pressable>
      </View>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })} keyboardDismissMode="interactive">
        {session.tiles.length > 0 && <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 18 }}><Tiles tiles={session.tiles} whole /></View>}
        {session.kind === 'priority' && <Text style={{ color: t.ink, fontSize: 22, fontWeight: '700', padding: 6 }}>{session.body}</Text>}
        {session.kind === 'priority' && session.url !== null && (
          <Pressable onPress={() => Linking.openURL(session.url as string)}><Text style={{ color: t.soft, fontSize: 15, padding: 6 }}>Open on GitHub ↗</Text></Pressable>
        )}
        {messages === null && failure === '' && <ActivityIndicator style={{ marginTop: 24 }} />}
        {failure !== '' && <Text style={{ color: t.soft, fontSize: 15, padding: 6 }}>{failure}</Text>}
        {(messages ?? []).map((message) => (
          <View key={message.id} style={{ alignSelf: message.mine ? 'flex-end' : 'flex-start', maxWidth: '86%' }}>
            <View style={{ backgroundColor: message.mine ? t.mine : t.card, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 }}>
              <Text selectable style={{ color: message.mine ? t.onMine : t.ink, fontSize: 17, lineHeight: 23 }}>{message.text}</Text>
            </View>
            {message.cost !== null && <Text style={{ color: t.soft, fontSize: 12, marginTop: 3, marginLeft: 8 }}>{dollars(message.cost)}</Text>}
          </View>
        ))}
        {working && <Text style={{ color: t.soft, fontSize: 15, padding: 6 }}>{bento.agent?.name ?? 'The agent'} is working…</Text>}
      </ScrollView>
      {bento.agent && (
        <Ask
          placeholder={thread === null ? `Ask ${bento.agent.name} about ${session.title}` : 'Reply'} bottom={insets.bottom}
          onSend={async (words) => {
            const said = thread === null && session.kind !== 'chat' ? `About ${session.title}: ${words}` : words;
            const into = await say(mac, bento, thread, said);
            setMessages((old) => [...(old ?? []), { id: `sent-${Date.now()}`, mine: true, text: said, at: new Date().toISOString(), cost: null }]);
            setWorking(true);
            setThread(into);
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}

function Home({ mac, onUnpaired }: { mac: Mac; onUnpaired: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [bento, setBento] = useState<Bento | null>(null);
  const [member, setMember] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState<Session | null>(null);
  const [change, setChange] = useState(0);
  const [pulling, setPulling] = useState(false);

  const read = useCallback(async () => {
    try {
      setBento(await loadBento(mac, member));
      setFailure('');
    } catch (error) {
      if (error instanceof Unpaired) onUnpaired();
      else setFailure(failureOf(error));
    }
  }, [mac, member, onUnpaired]);

  useEffect(() => {
    read();
  }, [read, change]);

  useEffect(() => {
    let going = true;
    (async () => {
      let cursor = 0;
      while (going) {
        try {
          const next = await mac.changes(cursor);
          if (next !== cursor && cursor !== 0 && going) setChange((n) => n + 1);
          cursor = next;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (going) setChange((n) => n + 1);
        }
      }
    })();
    const heard = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        mac.close();
        setChange((n) => n + 1);
      }
    });
    return () => {
      going = false;
      heard.remove();
    };
  }, [mac]);

  const unpair = (): void => Alert.alert(mac.name, build(), [
    { text: 'Unpair this phone', style: 'destructive', onPress: () => forget().then(onUnpaired) },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const mine = bento === null || bento.of.id === bento.me.id;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.ground }}>
      <ScrollView
        style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingTop: insets.top + 12, gap: 14 }} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); read().finally(() => setPulling(false)); }} />}
      >
        <Pressable onLongPress={unpair} style={{ paddingHorizontal: 6 }}>
          <Text testID="company" style={{ color: t.ink, fontSize: 34, fontWeight: '700' }}>{bento?.company ?? 'Coconuts'}</Text>
        </Pressable>
        {bento !== null && bento.people.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 6 }}>
            {[bento.me, ...bento.people].map((person) => {
              const chosen = person.id === bento.of.id;
              return (
                <Pressable key={person.id} testID={`person-${person.name}`} onPress={() => setMember(person.id === bento.me.id ? null : person.id)} style={{ backgroundColor: chosen ? t.mine : t.card, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 }}>
                  <Text style={{ color: chosen ? t.onMine : t.ink, fontSize: 15, fontWeight: '600' }}>{person.id === bento.me.id ? 'You' : person.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        {failure !== '' && <Text style={{ color: t.soft, fontSize: 15, paddingHorizontal: 6 }}>{failure}</Text>}
        {bento === null && failure === '' && <ActivityIndicator style={{ marginTop: 40 }} />}
        {bento !== null && bento.sessions.length === 0 && (
          <Text style={{ color: t.soft, fontSize: 17, paddingHorizontal: 6, paddingTop: 30 }}>{mine ? 'Ask a question. The answer stays here as a widget.' : `${bento.of.name} has nothing here yet.`}</Text>
        )}
        {bento !== null && <Grid sessions={bento.sessions} onOpen={setOpen} />}
      </ScrollView>
      {bento !== null && mine && bento.agent && (
        <Ask
          placeholder={`Ask ${bento.agent.name}`} bottom={insets.bottom}
          onSend={async (words) => {
            const thread = await say(mac, bento, null, words);
            setOpen({ id: `chat:${thread}`, kind: 'chat', title: words, body: '', tiles: [], working: true, unread: 0, cost: null, at: new Date().toISOString(), thread, url: null });
            setChange((n) => n + 1);
          }}
        />
      )}
      <Modal visible={open !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(null)}>
        {open !== null && bento !== null && (
          <SafeAreaProvider>
            <Chat mac={mac} bento={bento} session={open} change={change} onClose={() => { setOpen(null); setChange((n) => n + 1); }} />
          </SafeAreaProvider>
        )}
      </Modal>
    </KeyboardAvoidingView>
  );
}

function Root() {
  const t = useTheme();
  const [mac, setMac] = useState<Mac | null | undefined>(undefined);
  useUpdates();
  useEffect(() => {
    savedMac().then(setMac);
  }, []);
  if (mac === undefined) return <View style={{ flex: 1, backgroundColor: t.ground }} />;
  if (mac === null) {
    return RELAY === ''
      ? <View style={{ flex: 1, backgroundColor: t.ground, padding: 28, justifyContent: 'center' }}><Text style={{ color: t.soft, fontSize: 17 }}>This build has no company, so it reaches no Mac.</Text></View>
      : <Pair onMac={setMac} />;
  }
  return <Home mac={mac} onUnpaired={() => { mac.close(); setMac(null); }} />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Root />
    </SafeAreaProvider>
  );
}
