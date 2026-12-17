import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS, ActivityIndicator, AppState, Dimensions, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View,
  useColorScheme, useWindowDimensions, type HostInstance,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { GestureDetector, GestureHandlerRootView, usePanGesture, type PanGestureConfig } from 'react-native-gesture-handler';
import Animated, { LinearTransition, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle,
  useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { add, ago, ask, dollars, loadBento, loadMessages, moved, pictureOf, putOrder, remove, reply, toTop, type Bento, type Message, type Session, type Tile } from './lib/data';
import { RELAY, Unpaired, pair, pairingCode, savedMac, setupOfBox, setupOfLink, type Mac } from './lib/mac';
import { clearWidgets, idOfLink, publish, widgetSessions } from './lib/home-screen';
import { checkWidgetAccess, scheduleWidgets, widgetScale } from './lib/widget-refresh';
import { homeScreen } from './modules/coconut-widgets';
import { onTap, onToken, register, sessionOf, disconnectPhone } from './lib/notify';
import { useTheme, type Theme } from './lib/theme';
import { BOX, MARK, holes } from './lib/juggle';
import type { Box, Setup } from './lib/tunnel';
import { build, useUpdates } from './lib/updates';

const failureOf = (error: unknown): string => (error instanceof TypeError ? 'Your Mac is not reachable.' : (error instanceof Error ? error.message : String(error)));

function Juggle({ size = 22, fill = false }: { size?: number; fill?: boolean }) {
  const t = useTheme();
  const still = useReducedMotion();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (still) return;
    const began = Date.now();
    let frame = requestAnimationFrame(function tick() {
      setSeconds((Date.now() - began) / 1000);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [still]);
  const juggler = (
    <View testID="juggle" accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ width: BOX.width * size, height: BOX.height * size, overflow: 'hidden' }}>
      {(still ? MARK : holes(seconds)).map((hole, index) => (
        <View key={index} style={{ position: 'absolute', left: (hole.x - 0.5) * size, top: (hole.y - 0.5) * size, width: size, height: size, borderRadius: size / 2, backgroundColor: t.ink }} />
      ))}
    </View>
  );
  return fill ? <View style={{ height: Dimensions.get('window').height * 0.7, alignItems: 'center', justifyContent: 'center' }}>{juggler}</View> : juggler;
}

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

  const [scanning, setScanning] = useState(false);
  const [permission, request] = useCameraPermissions();
  const taken = useRef(false);

  const take = useCallback((value: string): boolean => {
    const setup = setupOfLink(value);
    if (!setup || taken.current) return false;
    taken.current = true;
    setScanning(false);
    finish(setup).finally(() => {
      taken.current = false;
    });
    return true;
  }, [finish]);

  useEffect(() => {
    Linking.getInitialURL().then((url) => url && take(url)).catch(() => undefined);
    const heard = Linking.addEventListener('url', ({ url }) => take(url));
    return () => heard.remove();
  }, [take]);

  const pasted = (value: string): void => {
    setLink(value);
    take(value);
  };
  const scan = async (): Promise<void> => {
    const allowed = permission?.granted || (await request()).granted;
    if (allowed) setScanning(true);
    else setNote('Coconuts may not use the camera. Allow it in Settings, or use the command.');
  };
  const command = box ? `coconuts member pair ${box.code} ` : '';

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.ground }} contentContainerStyle={{ padding: 28, paddingTop: insets.top + 56, gap: 18 }} keyboardShouldPersistTaps="handled">
      <Text style={{ color: t.ink, fontSize: 34, fontWeight: '700' }}>Coconuts</Text>
      <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>Pair with the Mac of your company. On that Mac, run this and scan its code:</Text>
      <View style={{ backgroundColor: t.card, borderRadius: 22, padding: 20 }}>
        <Text selectable style={{ color: t.ink, fontSize: 17, lineHeight: 26, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}>coconuts member invite &lt;your name&gt;</Text>
      </View>
      {scanning ? (
        <View style={{ height: 320, borderRadius: 22, overflow: 'hidden', backgroundColor: '#000000' }}>
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (!take(data)) setNote('This is not a pairing code of Coconuts.'); }} />
        </View>
      ) : (
        <Pressable testID="scan" onPress={scan} style={({ pressed }) => ({ backgroundColor: t.mine, borderRadius: 22, padding: 18, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
          <Text style={{ color: t.onMine, fontSize: 17, fontWeight: '600' }}>Scan the QR code</Text>
        </Pressable>
      )}
      <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>Or run this on the Mac, with your name at the end:</Text>
      <Pressable
        testID="copy" disabled={!box} onPress={() => Clipboard.setStringAsync(command).then(() => setNote('Copied. Paste it in the Terminal of the Mac and add your name.'))}
        style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 22, padding: 20, gap: 10, opacity: pressed ? 0.7 : 1 })}
      >
        {box ? (
          <>
            <Text testID="pair-code" style={{ color: t.ink, fontSize: 17, lineHeight: 26, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}>{command}&lt;your name&gt;</Text>
            <Text style={{ color: t.soft, fontSize: 13 }}>Tap to copy</Text>
          </>
        ) : <View style={{ alignItems: 'center' }}><Juggle size={10} /></View>}
      </Pressable>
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

// The bars of a tile, the newest last and the strongest: each as high as its share of the highest.
function Bars({ bars }: { bars: number[] }) {
  const t = useTheme();
  const top = Math.max(...bars, 0);
  return (
    <View testID="bars" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 36, marginTop: 10 }}>
      {bars.map((bar, i) => (
        <View key={i} style={{ flex: 1, height: Math.max(2, top > 0 ? Math.round((36 * Math.max(bar, 0)) / top) : 2), borderRadius: 3, backgroundColor: i === bars.length - 1 ? t.ink : t.faint }} />
      ))}
    </View>
  );
}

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
            {/* `up` says whether the change is good, and `rise` where the arrow points (board-page.md). */}
            {tile.delta && <Text style={{ color: tile.delta.up ? t.good : t.bad, fontSize: 13 }}>{tile.delta.rise ? '↑' : '↓'} {tile.delta.text}</Text>}
            {tile.kind === 'hero' && i === 0 && (tile.bars ?? []).some((bar) => bar > 0) && <Bars bars={tile.bars ?? []} />}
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

const settle = LinearTransition.duration(180);
const haptic = () => {
  if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
};

type Rect = { id: string; x: number; y: number; w: number; h: number };
type Drag = ReturnType<typeof useDrag>;

function useDrag(enabled: boolean, move: (from: string, to: string) => void, hold: (s: Session) => void) {
  const { height } = useWindowDimensions();
  const [lifted, setLifted] = useState<string | null>(null);
  const views = useRef(new Map<string, HostInstance>()).current;
  const rects = useSharedValue<Rect[]>([]);
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const offset = useSharedValue(0);
  const content = useSharedValue(0);
  const viewport = useSharedValue(0);
  const start = useSharedValue(0);
  const finger = useSharedValue({ x: 0, y: 0, dx: 0, dy: 0 });
  const onScroll = useAnimatedScrollHandler((e) => { offset.value = e.contentOffset.y; });
  const edge = useFrameCallback(({ timeSincePreviousFrame }) => {
    const { y, dx, dy } = finger.value;
    if (Math.hypot(dx, dy) < 6) return;
    const direction = y < 110 ? -1 : y > height - 130 ? 1 : 0;
    if (!direction) return;
    const next = Math.max(0, Math.min(content.value - viewport.value, offset.value + direction * 0.8 * Math.min(timeSincePreviousFrame ?? 0, 32)));
    if (next !== offset.value) scrollTo(scroller, 0, next, false);
  }, false);
  useEffect(() => {
    edge.setActive(lifted !== null);
    return () => edge.setActive(false);
  }, [lifted, edge]);

  // Block the browser's own scroll only after the hold has lifted a widget.
  useEffect(() => {
    if (Platform.OS !== 'web' || !lifted) return;
    const prevent = (event: TouchEvent) => event.preventDefault();
    window.addEventListener('touchmove', prevent, { passive: false });
    return () => window.removeEventListener('touchmove', prevent);
  }, [lifted]);

  const target = useDerivedValue(() => {
    const { x, y } = finger.value;
    const row = y + offset.value - start.value;
    let nearest = Infinity;
    let to = '';
    for (const r of rects.value) {
      if (x >= r.x && x <= r.x + r.w && row >= r.y && row <= r.y + r.h) return r.id;
      const distance = Math.hypot(x - r.x - r.w / 2, row - r.y - r.h / 2);
      if (distance < nearest) [nearest, to] = [distance, r.id];
    }
    return to;
  });
  const lift = (id: string) => {
    setLifted(id);
    haptic();
    rects.value = Array.from(views, ([key, view]) => {
      const { x, y, width: w, height: h } = view.getBoundingClientRect();
      return { id: key, x, y, w, h };
    });
  };
  const finish = (session: Session, to: string, moved: boolean, canceled: boolean) => {
    setLifted(null);
    rects.value = [];
    if (canceled) return;
    if (!moved) return hold(session);
    if (to && session.id !== to) {
      haptic();
      move(session.id, to);
    }
  };
  return { enabled, lifted, views, lift, finish, hold, scroller, onScroll, offset, content, viewport, start, finger, target };
}

const Shown = React.createContext<{ mac: Mac; bento: Bento } | null>(null);

function Picture({ session, large }: { session: Session; large: boolean }) {
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const shown = React.useContext(Shown);
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const page = session.page;
  useEffect(() => {
    if (shown === null || page === null) return;
    let going = true;
    setFailed(false);
    pictureOf(shown.mac, shown.bento, page, large ? 'large' : 'medium', dark).then((found) => { if (going) setUri(found); }).catch(() => { if (going) setFailed(true); });
    return () => { going = false; };
  }, [shown, page, large, session.at, dark]);
  if (failed && uri === null) return session.body === '' ? null : <Text numberOfLines={8} style={{ color: t.ink, fontSize: 16, lineHeight: 22 }}>{session.body}</Text>;
  return (
    <View testID={`picture-${session.id}`} style={{ aspectRatio: large ? 364 / 382 : 364 / 170, borderRadius: 14, overflow: 'hidden', backgroundColor: t.faint }}>
      {uri !== null && <Image source={{ uri }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />}
    </View>
  );
}

function Widget({ session, onOpen, drag }: { session: Session; onOpen: () => void; drag: Drag }) {
  const t = useTheme();
  const lifted = drag.lifted === session.id;
  const { id } = session;
  const { lift, finish, offset, start, finger, target } = drag;
  const held = useRef(false);
  const begin = () => {
    held.current = true;
    lift(id);
  };
  const end = (to: string, moved: boolean, canceled: boolean) => finish(session, to, moved, canceled);
  const enabled = drag.enabled && session.kind !== 'running';
  const reduced = useReducedMotion();
  // The detector sets these on mount. Gesture Handler reads the config again after a render.
  const web = { touchAction: 'pan-y', userSelect: drag.lifted === null ? 'auto' : 'none' } as const;
  const config: PanGestureConfig & typeof web = {
    touchAction: web.touchAction, userSelect: web.userSelect, enabled, activateAfterLongPress: 450,
    onActivate: (e) => {
      'worklet';
      start.value = offset.value;
      finger.value = { x: e.absoluteX, y: e.absoluteY, dx: 0, dy: 0 };
      scheduleOnRN(begin);
    },
    onUpdate: (e) => {
      'worklet';
      finger.value = { x: e.absoluteX, y: e.absoluteY, dx: e.translationX, dy: e.translationY };
    },
    onDeactivate: (e) => {
      'worklet';
      scheduleOnRN(end, target.value, Math.hypot(e.translationX, e.translationY) >= 6, e.canceled);
    },
  };
  const pan = usePanGesture(config);
  const movement = useAnimatedStyle(() => ({
    opacity: target.value === id && !lifted ? 0.55 : 1,
    transform: [
      { translateX: lifted ? finger.value.dx : 0 },
      { translateY: lifted ? finger.value.dy + offset.value - start.value : 0 },
      { scale: withTiming(lifted && !reduced ? 1.035 : 1, { duration: 130 }) },
    ],
  }));
  const answered = session.body !== '' || session.tiles.length > 0 || session.page !== null;
  const strong = session.kind === 'priority';
  const foot = [session.working && session.kind === 'chat' ? 'Working…' : '', session.by, dollars(session.cost), ago(session.at)].filter((part) => part !== '').join(' · ');
  return (
    <GestureDetector gesture={pan} {...web}>
    <Animated.View layout={settle}
      ref={(view: HostInstance | null) => { if (view) drag.views.set(id, view); else drag.views.delete(id); }}
      style={[{
        zIndex: lifted ? 10 : 0, elevation: lifted ? 10 : 0, borderRadius: 24,
        shadowColor: '#000000', shadowOpacity: lifted ? 0.25 : 0, shadowRadius: 16, shadowOffset: { width: 0, height: 8 },
      }, movement]}
    >
    <Pressable
      testID={`widget-${session.id}`} onPressIn={() => { held.current = false; }}
      onPress={() => { if (!held.current) onOpen(); }}
      onLongPress={() => { if (!enabled) drag.hold(session); }}
      style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 24, padding: 18, gap: 10, opacity: pressed && !lifted ? 0.7 : 1 })}
    >
      <Text numberOfLines={answered ? 2 : 5} style={{ color: answered ? t.soft : t.ink, fontSize: answered ? 13 : 17, fontWeight: '600', lineHeight: answered ? 17 : 22 }}>{session.title}</Text>
      {session.tiles.length > 0 && <Tiles tiles={session.tiles} whole={false} />}
      {session.tiles.length === 0 && session.page !== null && <Picture session={session} large={false} />}
      {session.body !== '' && session.tiles.length === 0 && session.page === null && (
        <Text numberOfLines={8} style={{ color: session.failed ? t.bad : t.ink, fontSize: strong ? 20 : 16, fontWeight: strong ? '700' : '400', lineHeight: strong ? 25 : 22 }}>{session.body}</Text>
      )}
      {foot !== '' && <Text style={{ color: t.soft, fontSize: 12 }}>{foot}</Text>}
    </Pressable>
    </Animated.View>
    </GestureDetector>
  );
}

const weight = (session: Session): number => 3 + Math.min(7, Math.ceil(session.body.length / 22)) + Math.ceil(session.title.length / 20);

function Grid({ sessions, onOpen, drag }: { sessions: Session[]; onOpen: (session: Session) => void; drag: Drag }) {
  const blocks: (Session | [Session[], Session[]])[] = [];
  for (const session of sessions) {
    if (session.tiles.length > 0 || session.page !== null || session.kind !== 'chat') {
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
  const holds = (session: Session): boolean => session.id === drag.lifted;
  return (
    <View style={{ gap: 12 }}>
      {blocks.map((block, i) => (Array.isArray(block) ? (
        <Animated.View layout={settle} key={i} style={{ flexDirection: 'row', gap: 12, zIndex: block.some((column) => column.some(holds)) ? 10 : 0 }}>
          {block.map((column, c) => (
            <View key={c} style={{ flex: 1, gap: 12, marginTop: c === 1 && column.length > 0 ? 26 : 0, zIndex: column.some(holds) ? 10 : 0 }}>
              {column.map((session) => <Widget key={session.id} session={session} onOpen={() => onOpen(session)} drag={drag} />)}
            </View>
          ))}
        </Animated.View>
      ) : <Animated.View layout={settle} key={block.id} style={{ zIndex: holds(block) ? 10 : 0 }}><Widget session={block} onOpen={() => onOpen(block)} drag={drag} /></Animated.View>))}
    </View>
  );
}

interface Choice { text: string; bad?: boolean; onPress: () => void }
interface MenuOf { title: string; note?: string; choices: Choice[] }

function Menu({ menu, onClose }: { menu: MenuOf | null; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={menu !== null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable testID="menu-close" onPress={onClose} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' }}>
        {menu !== null && (
          <View style={{ backgroundColor: t.ground, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 12, paddingBottom: insets.bottom + 12, gap: 8 }}>
            <View style={{ padding: 10, gap: 4 }}>
              <Text numberOfLines={2} style={{ color: t.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' }}>{menu.title}</Text>
              {menu.note !== undefined && menu.note !== '' && <Text testID="menu-note" style={{ color: t.soft, fontSize: 13, textAlign: 'center' }}>{menu.note}</Text>}
            </View>
            <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>{menu.choices.map((choice, index) => (
              <Pressable key={index} testID={`menu-${choice.text}`} onPress={() => { onClose(); choice.onPress(); }} style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 18, padding: 16, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
                <Text style={{ color: choice.bad ? t.bad : t.ink, fontSize: 17, fontWeight: '600' }}>{choice.text}</Text>
              </Pressable>
            ))}</ScrollView>
          </View>
        )}
      </Pressable>
    </Modal>
  );
}

// Drafts belong to this pairing and disappear when the member unpairs.
type Draft = { words: string; busy: boolean; failure: string };
const emptyDraft: Draft = { words: '', busy: false, failure: '' };
const useDrafts = () => useState<Record<string, Draft>>({});
const Drafts = React.createContext<ReturnType<typeof useDrafts> | null>(null);

function DraftProvider({ children, idle }: { children: React.ReactNode; idle: Bento | null }) {
  const t = useTheme();
  const drafts = useDrafts();
  const busy = Object.values(drafts[0]).some((draft) => draft.busy || draft.words !== '');
  const cancelUpdate = useUpdates(busy ? null : idle);
  return (
    <Drafts.Provider value={drafts}>
      <KeyboardAvoidingView onTouchStart={cancelUpdate} behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.ground }}>
        {children}
      </KeyboardAvoidingView>
    </Drafts.Provider>
  );
}

// The select of the repository, in the ask box: its placeholder with an up and down chevron, and the select of the
// platform (the menu of a <select> in a browser, the action sheet on an iPhone, the menu of the app on Android).
function RepoSelect({ repos, value, onChange, onMenu }: { repos: string[]; value: string | null; onChange: (repo: string | null) => void; onMenu: (menu: MenuOf) => void }) {
  const t = useTheme();
  const none = 'No repository';
  const choose = (): void => {
    const names = value === null ? repos : [...repos, none];
    const pick = (name: string): void => onChange(name === none ? null : name);
    if (Platform.OS === 'web') return;
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title: 'Select repository', options: [...names, 'Cancel'], cancelButtonIndex: names.length },
        (index) => { if (index < names.length) pick(names[index]); },
      );
    } else {
      onMenu({ title: 'Select repository', choices: names.map((name) => ({ text: name, onPress: () => pick(name) })) });
    }
  };
  const chevron = (turn: string) => <View style={{ width: 6, height: 6, borderColor: t.soft, borderTopWidth: 1.5, borderLeftWidth: 1.5, transform: [{ rotate: turn }] }} />;
  return (
    <Pressable testID="repo" onPress={choose} accessibilityRole="button" accessibilityLabel={`Repository: ${value ?? 'none'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 36, paddingHorizontal: 12, borderRadius: 18, flexShrink: 1 }}>
      <Text testID="repo-name" numberOfLines={1} style={{ color: value === null ? t.soft : t.ink, fontSize: 15, fontWeight: '500', flexShrink: 1 }}>{value === null ? 'Select repository' : value.split('/')[1]}</Text>
      <View style={{ gap: 3, alignItems: 'center' }}>{chevron('45deg')}{chevron('225deg')}</View>
      {Platform.OS === 'web' && React.createElement('select', {
        'data-testid': 'repo-select', 'aria-label': 'Select repository', value: value ?? '',
        onChange: (event: { target: { value: string } }) => onChange(event.target.value === '' ? null : event.target.value),
        style: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', fontSize: 16 },
      }, [
        <option key="" value="">{value === null ? 'Select repository' : none}</option>,
        ...repos.map((name) => <option key={name} value={name}>{name}</option>),
      ])}
    </Pressable>
  );
}

function Ask({ draft, placeholder, onSend, bottom, select }: { draft: string; placeholder: string; onSend: (words: string) => Promise<void>; bottom: number; select?: React.ReactNode }) {
  const t = useTheme();
  const [drafts, setDrafts] = React.useContext(Drafts)!;
  const { words, busy, failure } = drafts[draft] ?? emptyDraft;
  const update = (change: Partial<Draft>) => setDrafts((all) => ({
    ...all, [draft]: { ...(all[draft] ?? emptyDraft), ...change },
  }));
  const send = async (): Promise<void> => {
    const said = words.trim();
    if (said === '' || busy) return;
    update({ busy: true, failure: '' });
    try {
      await onSend(said);
      setDrafts((all) => ({
        ...all, [draft]: all[draft].words === words ? emptyDraft : { ...all[draft], busy: false },
      }));
    } catch (error) {
      update({ busy: false, failure: `Not sent. ${failureOf(error)}` });
    }
  };
  return (
    <View style={{ paddingBottom: bottom + 8, backgroundColor: t.ground, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
      {failure !== '' && <Text testID="ask-failure" style={{ color: t.bad, fontSize: 13, paddingHorizontal: 22, paddingTop: 8 }}>{failure}</Text>}
      {select === undefined ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 8 }}>
          <TextInput
            testID="ask" value={words} onChangeText={(value) => update({ words: value })} placeholder={placeholder} placeholderTextColor={t.soft} multiline rows={1} onSubmitEditing={Platform.OS === 'web' ? send : undefined}
            style={{ flex: 1, maxHeight: 140, backgroundColor: t.card, color: t.ink, borderRadius: 22, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, fontSize: 17 }}
          />
          <Pressable testID="ask-send" onPress={send} disabled={words.trim() === '' || busy} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: words.trim() === '' ? t.faint : t.mine, alignItems: 'center', justifyContent: 'center' }}>
            {busy ? <ActivityIndicator color={t.onMine} /> : <Text style={{ color: words.trim() === '' ? t.soft : t.onMine, fontSize: 22, fontWeight: '700', marginTop: -2 }}>↑</Text>}
          </Pressable>
        </View>
      ) : (
        <View style={{ marginHorizontal: 12, marginTop: 8, backgroundColor: t.card, borderRadius: 24 }}>
          <TextInput
            testID="ask" value={words} onChangeText={(value) => update({ words: value })} placeholder={placeholder} placeholderTextColor={t.soft} multiline rows={1} onSubmitEditing={Platform.OS === 'web' ? send : undefined}
            style={[{ maxHeight: 140, color: t.ink, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 6, fontSize: 17 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingLeft: 6, paddingRight: 8, paddingBottom: 8 }}>
            {select}
            <Pressable testID="ask-send" onPress={send} disabled={words.trim() === '' || busy} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: words.trim() === '' ? t.faint : t.mine, alignItems: 'center', justifyContent: 'center' }}>
              {busy ? <ActivityIndicator color={t.onMine} /> : <Text style={{ color: words.trim() === '' ? t.soft : t.onMine, fontSize: 19, fontWeight: '700', marginTop: -2 }}>↑</Text>}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

function Chat({ mac, bento, session, change, onChange, onClose }: { mac: Mac; bento: Bento; session: Session; change: number; onChange: () => void; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<Message[] | null>(session.thread === null ? [] : null);
  const [failure, setFailure] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  const mine = session.owner === bento.me.id;

  useEffect(() => {
    if (session.thread === null) return;
    let going = true;
    const read = (): void => {
      loadMessages(mac, bento, session).then((found) => {
        if (!going) return;
        setMessages(found);
        setFailure('');
      }).catch((error) => going && setFailure(failureOf(error)));
    };
    read();
    const timer = setInterval(read, 4000);
    return () => {
      going = false;
      clearInterval(timer);
    };
  }, [mac, bento.room, bento.me.id, session.id, session.thread, session.owner, session.chat, change]);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.ground }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: Platform.OS === 'ios' ? 18 : insets.top + 12, paddingBottom: 10 }}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>{session.title}</Text>
          <Text style={{ color: t.soft, fontSize: 13 }}>{[session.by || bento.agent?.name || '', dollars(session.cost)].filter((part) => part !== '').join(' · ')}</Text>
        </View>
        <Pressable testID="chat-close" onPress={onClose} hitSlop={12} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.faint, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.soft, fontSize: 16, fontWeight: '700' }}>✕</Text>
        </Pressable>
      </View>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }}
        keyboardDismissMode="interactive" scrollEventThrottle={16}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          follow.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 40;
        }}
        onContentSizeChange={() => { if (follow.current) scroll.current?.scrollToEnd({ animated: false }); }}
      >
        {session.tiles.length > 0 && <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 18 }}><Tiles tiles={session.tiles} whole /></View>}
        {session.tiles.length === 0 && session.page !== null && <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 12 }}><Picture session={session} large /></View>}
        {session.kind === 'priority' && <Text style={{ color: t.ink, fontSize: 22, fontWeight: '700', padding: 6 }}>{session.body}</Text>}
        {session.kind === 'priority' && session.url !== null && (
          <Pressable onPress={() => Linking.openURL(session.url as string)}><Text style={{ color: t.soft, fontSize: 15, padding: 6 }}>Open on GitHub ↗</Text></Pressable>
        )}
        {messages === null && failure === '' && <View style={{ alignItems: 'center', marginTop: 24 }}><Juggle size={12} /></View>}
        {failure !== '' && <Text style={{ color: t.soft, fontSize: 15, padding: 6 }}>{failure}</Text>}
        {(messages ?? []).map((message) => (
          <View key={message.id} style={{ alignSelf: message.mine ? 'flex-end' : 'flex-start', maxWidth: '86%' }}>
            <View style={{ backgroundColor: message.mine ? t.mine : t.card, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 }}>
              <Text selectable style={{ color: message.mine ? t.onMine : t.ink, fontSize: 17, lineHeight: 23 }}>{message.text}</Text>
            </View>
            {message.cost !== null && <Text style={{ color: t.soft, fontSize: 12, marginTop: 3, marginLeft: 8 }}>{dollars(message.cost)}</Text>}
          </View>
        ))}
        {session.working && <Text style={{ color: t.soft, fontSize: 15, padding: 6 }}>{bento.agent?.name ?? 'The agent'} is working…</Text>}
        {session.failed && <Text style={{ color: t.bad, fontSize: 15, padding: 6 }}>{session.body}</Text>}
      </ScrollView>
      {session.kind === 'chat' && !mine && (
        <Text style={{ color: t.soft, fontSize: 13, textAlign: 'center', paddingHorizontal: 18, paddingTop: 8, paddingBottom: insets.bottom + 12 }}>Only {session.by || 'the member who asked'} writes in this session.</Text>
      )}
      {session.kind === 'chat' && mine && session.thread !== null && (
        <Ask
          draft={session.id} placeholder="Reply" bottom={insets.bottom}
          onSend={async (words) => {
            await reply(mac, bento, session, words);
            follow.current = true;
            setMessages((old) => [...(old ?? []), { id: `sent-${Date.now()}`, mine: true, text: words, at: new Date().toISOString(), cost: null }]);
            onChange();
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}

function Home({ mac, onUnpaired }: { mac: Mac; onUnpaired: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [company, setCompany] = useState<Bento | null>(null);
  const [bento, setBento] = useState<Bento | null>(null);
  const visited = useRef(new Map<string | null, Bento>()).current;
  const switching = useRef<Bento | undefined>(undefined);
  const [member, setMember] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState<Session | null>(null);
  const [repo, setRepo] = useState<string | null>(null);
  const [change, setChange] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [menu, setMenu] = useState<MenuOf | null>(null);
  const openSession = useCallback((session: Session) => {
    const active = session.active;
    setMenu(null);
    if (!active) return setOpen(session);
    if (active.length === 1 && !session.hasGroups) return setOpen(active[0]);
    setOpen(null);
    const note = session.hasGroups ? 'This app cannot open group chats yet.' : active.length ? '' : session.body;
    setMenu({ title: session.title, note,
      choices: active.map((item) => ({ text: item.title, onPress: () => setOpen(item) })) });
  }, []);

  const pending = useRef<((bento: Bento) => Session | undefined) | null>(null);
  const changed = useCallback(() => setChange((n) => n + 1), []);

  const request = useRef(0);
  const needsRead = useRef(true);
  const disconnect = useCallback(async () => {
    if (request.current < 0) return;
    request.current = -1;
    try {
      await disconnectPhone(mac);
    } catch (error) {
      request.current = 0;
      setFailure(failureOf(error));
      return;
    }
    onUnpaired();
  }, [mac, onUnpaired]);

  // Reading another member records a view on the Mac. Cache only the people we actually visit.
  const select = (id: string | null) => {
    if (!company || request.current < 0 || id === member) return;
    request.current++;
    switching.current = company;
    setMember(id);
    setFailure('');
    const saved = visited.get(id);
    setBento(saved && (id === null || (saved.viewUntil ?? 0) > Date.now()) ? saved : null);
  };

  const read = useCallback(async () => {
    if (request.current < 0) return;
    const current = ++request.current;
    try {
      const known = switching.current;
      switching.current = undefined;
      const found = await loadBento(mac, member, known);
      if (current !== request.current) return;
      if (!known) {
        const ids = new Set<string | null>([null, ...found.people.map((p) => p.id)]);
        for (const id of visited.keys()) if (!ids.has(id)) visited.delete(id);
      }
      visited.set(found.of.id === found.me.id ? null : found.of.id, found);
      if (member !== null && found.of.id !== member) {
        setMember(null);
        setOpen(null);
        setMenu(null);
      }
      setCompany(found);
      setBento(found);
      if (pending.current && found.of.id === found.me.id) {
        const target = pending.current(found);
        pending.current = null;
        if (target) openSession(target);
      }
      setFailure('');
      publish(mac, found, homeScreen, widgetScale()).catch(() => undefined);
    } catch (error) {
      if (current !== request.current) return;
      if (error instanceof Unpaired) disconnect();
      else {
        if (member !== null) {
          visited.delete(member);
          setBento(null);
          setOpen(null);
          setMenu(null);
        }
        setFailure(failureOf(error));
      }
    } finally {
      if (current === request.current) {
        needsRead.current = false;
        setPulling(false);
      }
    }
  }, [mac, member, disconnect, openSession, visited]);

  useEffect(() => {
    let going = true;
    (async () => {
      let cursor = 0;
      while (going) {
        try {
          const next = await mac.changes(cursor);
          if (next !== cursor && cursor !== 0 && going) changed();
          cursor = next;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (going) changed();
        }
      }
    })();
    checkWidgetAccess().catch(() => undefined);
    const heard = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        checkWidgetAccess().catch(() => undefined);
        mac.close();
        changed();
      }
    });
    return () => {
      going = false;
      heard.remove();
    };
  }, [mac, changed]);

  useEffect(() => {
    register(mac).catch(() => undefined);
    const token = onToken(mac);
    // Notifications and widgets both open a session on the member's own, refreshed bento.
    const take = (find: NonNullable<typeof pending.current>) => {
      pending.current = find;
      switching.current = undefined;
      setMember(null);
      setBento(visited.get(null) ?? null);
      changed();
    };
    const tap = onTap((chat) => take(({ sessions, me }) =>
      sessionOf(sessions.flatMap((s) => s.active ?? s).filter((s) => s.owner === me.id), chat)));
    const widget = (url: string | null | undefined) => {
      const id = url && idOfLink(url);
      if (id) take((found) => widgetSessions(found).find((s) => s.id === id));
    };
    Linking.getInitialURL().then(widget).catch(() => undefined);
    const heard = Linking.addEventListener('url', ({ url }) => widget(url));
    return () => {
      heard.remove();
      token();
      tap();
    };
  }, [mac, changed, visited]);

  const unpair = (): void => setMenu({ title: mac.name, note: build(), choices: [{ text: 'Unpair this phone', bad: true, onPress: disconnect }] });

  const mine = bento === null || bento.of.id === bento.me.id;
  const act = (work: Promise<unknown>): void => {
    work.then(changed).catch((error) => setMenu({ title: 'Not done', note: failureOf(error), choices: [] }));
  };
  const hold = (session: Session): void => {
    if (bento === null || !bento.kept || session.kind === 'running' || session.kind === 'priority') return;
    setMenu({ title: session.title, choices: mine ? [
      { text: 'Move to the top', onPress: () => act(toTop(mac, bento, session.id)) },
      ...(session.pinned ? [] : [{ text: 'Remove from my bento', bad: true, onPress: () => act(remove(mac, bento, session.id)) }]),
    ] : [{ text: 'Add to my bento', onPress: () => act(add(mac, bento, session.id)) }] });
  };

  const [saving, setSaving] = useState(false);
  const drag = useDrag(!saving && mine && !!bento?.kept, (id, to) => {
    if (!bento) return;
    const order = moved(bento.sessions.map((s) => s.id), id, to);
    const byId = new Map(bento.sessions.map((s) => [s.id, s]));
    setBento({ ...bento, sessions: order.map((one) => byId.get(one) as Session) });
    setSaving(true);
    act(putOrder(mac, bento, order).finally(() => setSaving(false)));
  }, hold);

  const refresh = () => {
    if (request.current < 0) return;
    request.current++; // Invalidate any earlier read before showing the indicator.
    setPulling(true);
    changed();
  };

  // A lift pauses reads. Only a change or an interrupted read needs a refresh on release.
  useEffect(() => { needsRead.current = true; }, [read, change, saving]);
  useEffect(() => {
    if (!needsRead.current || drag.lifted !== null || saving) return;
    read();
    return () => { if (request.current >= 0) request.current++; };
  }, [read, change, drag.lifted, saving]);

  const shown = open === null ? null : bento?.sessions.find((s) => s.id === open.id) ?? open;
  const top = bento?.sessions.find((s) => s.kind === 'priority') ?? null;
  const band = failure !== '' ? failure : top?.body ?? '';

  const shownValue = useMemo(() => (bento === null ? null : { mac, bento }), [mac, bento]);
  const idle = mine && member === null && !shown && !menu && !pulling && !drag.lifted;
  return (
    <DraftProvider idle={idle ? bento : null}>
    <Shown.Provider value={shownValue}>
      {band !== '' && (
        <Pressable testID="band" onPress={() => (failure !== '' ? changed() : top && setOpen(top))} style={{ backgroundColor: '#d70015', paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: 18 }}>
          <Text numberOfLines={1} style={{ color: '#ffffff', fontSize: 15 }}>
            <Text style={{ fontWeight: '700' }}>{failure !== '' ? 'Not connected' : 'Top priority'}</Text>{`  ${band}`}
          </Text>
        </Pressable>
      )}
      <Animated.ScrollView
        ref={drag.scroller} scrollEnabled={drag.lifted === null} scrollEventThrottle={16}
        onScroll={drag.onScroll}
        onContentSizeChange={(_, h) => { drag.content.value = h; }}
        onLayout={(e) => { drag.viewport.value = e.nativeEvent.layout.height; }}
        style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, padding: 12, paddingTop: band !== '' ? 12 : insets.top + 12, gap: 14, width: '100%', maxWidth: 720, alignSelf: 'center' }} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={refresh} />}
      >
        {company !== null && company.people.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 6 }}>
            {[company.me, ...company.people].map((person) => {
              const chosen = person.id === (member ?? company.me.id);
              return (
                <Pressable key={person.id} testID={`person-${person.name}`} onPress={() => select(person.id === company.me.id ? null : person.id)} style={{ backgroundColor: chosen ? t.mine : t.card, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 }}>
                  <Text style={{ color: chosen ? t.onMine : t.ink, fontSize: 15, fontWeight: '600' }}>{person.id === company.me.id ? 'You' : person.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        {bento === null && failure === '' && <Juggle fill />}
        {bento !== null && bento.sessions.length === 0 && (
          <Text style={{ color: t.soft, fontSize: 17, paddingHorizontal: 6, paddingTop: 30 }}>{mine ? 'Ask a question. The answer stays here as a widget.' : `${bento.of.name} has nothing here yet.`}</Text>
        )}
        {bento !== null && <Grid key={bento.of.id} sessions={bento.sessions.filter((s) => s.kind !== 'priority')} onOpen={openSession} drag={drag} />}
        {/* The screen has no title: the empty space under the widgets holds the build and the unpair. */}
        <Pressable testID="space" accessibilityLabel="This phone" onLongPress={unpair} style={{ flexGrow: 1, minHeight: 96 }} />
      </Animated.ScrollView>
      {bento !== null && mine && bento.agent && (
        <Ask
          draft="ask" placeholder={`Ask ${bento.agent.name}`} bottom={insets.bottom}
          select={bento.repos.length > 0 ? <RepoSelect repos={bento.repos} value={repo} onChange={setRepo} onMenu={setMenu} /> : undefined}
          onSend={async (words) => {
            setOpen(await ask(mac, bento, words, repo));
            changed();
          }}
        />
      )}
      <Menu menu={menu} onClose={() => setMenu(null)} />
      <Modal visible={shown !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(null)}>
        {shown !== null && bento !== null && (
          <SafeAreaProvider>
            <Chat key={shown.id} mac={mac} bento={bento} session={shown} change={change} onChange={changed} onClose={() => { setOpen(null); changed(); }} />
          </SafeAreaProvider>
        )}
      </Modal>
    </Shown.Provider>
    </DraftProvider>
  );
}

function Root() {
  const t = useTheme();
  const [mac, setMac] = useState<Mac | null | undefined>(undefined);
  useEffect(() => {
    savedMac().then(setMac);
  }, []);
  const scheduling = useRef(Promise.resolve());
  useEffect(() => {
    if (mac === undefined) return;
    scheduling.current = scheduling.current.then(() => scheduleWidgets(mac !== null)).catch(() => undefined);
    // Retry on each unpaired launch if the previous widget write failed.
    if (mac === null) clearWidgets(homeScreen).catch(() => undefined);
  }, [mac]);
  if (mac === undefined) return <View style={{ flex: 1, backgroundColor: t.ground }} />;
  if (mac === null) {
    return RELAY === ''
      ? <View style={{ flex: 1, backgroundColor: t.ground, padding: 28, justifyContent: 'center' }}><Text style={{ color: t.soft, fontSize: 17 }}>This build has no company, so it reaches no Mac.</Text></View>
      : <Pair onMac={setMac} />;
  }
  return <Home mac={mac} onUnpaired={() => setMac(null)} />;
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Root />
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
