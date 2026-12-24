import { CameraView, useCameraPermissions } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState, Dimensions, Image, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View,
  useColorScheme, useWindowDimensions, type HostInstance,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { GestureDetector, GestureHandlerRootView, usePanGesture, type PanGestureConfig } from 'react-native-gesture-handler';
import Animated, { LinearTransition, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle,
  useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { add, ago, loadBento, loadSession, moved, pageOf, pictureOf, putOrder, remove, resize, toTop, type Bento, type Session, type Size, type Tile } from './lib/data';
import { RELAY, InvalidCode, Unpaired, appAddress, inviteOf, setupOfLink, type Mac } from './lib/mac';
import { Approval } from './lib/approval';
import { Brand, Button, CONNECT, Connect, Connector, Invite, Send, deadline, useInvite } from './lib/invite';
import { DEVICE, Device, LEAVE, PEOPLE, People, START, Start, hostedFailure, leaving } from './lib/hosted';
import { SAVED, forgetCode, kept, pair, savedMac, waitForMac, type Message } from './lib/store';
import { clearWidgets, idOfLink, publish, SIZES, widgetSessions } from './lib/home-screen';
import { scheduleWidgets, widgetScale } from './lib/widget-refresh';
import { homeScreen } from './modules/coconut-widgets';
import { onTap, onToken, register, disconnectPhone } from './lib/notify';
import { Page } from './lib/page';
import { useTheme, type Theme } from './lib/theme';
import { BOX, MARK, holes } from './lib/juggle';
import { hosted, type Setup } from './lib/tunnel';
import { build, useUpdates } from './lib/updates';

// A company with no Mac never reads the word.
const failureOf = (error: unknown, noMac = false): string => noMac ? hostedFailure(error) : (error instanceof TypeError ? 'Your Mac is not reachable.' : (error instanceof Error ? error.message : String(error)));
const THIS = 'Coconuts on ' + (Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'the web');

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

function Pair({ onMac, onStart = onMac }: { onMac: (mac: Mac) => void; onStart?: (mac: Mac) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [message, show] = useState<Message>();
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [scanning, setScanning] = useState(false);
  const [permission, request] = useCameraPermissions();
  const taken = useRef(false);
  // Where a company can start, the Mac stays closed, with no code and no polling, until the person opens it
  // or a code from an earlier visit still waits for its Mac.
  const [withMac, openMac] = useState(!START);
  useEffect(() => {
    if (START) kept('coconuts.code').then((saved) => { if (JSON.parse(saved ?? 'null')?.expires * 1000 > Date.now()) openMac(true); }).catch(() => undefined);
  }, []);

  const finish = useCallback(async (setup: Setup, fromCode = false) => {
    taken.current = true;
    setScanning(false);
    setNote('Pairing with ' + setup.name + '…');
    try {
      onMac(await pair(setup, THIS));
    } catch (error) {
      taken.current = false;
      if (fromCode && error instanceof InvalidCode) await forgetCode();
      setNote(failureOf(error, hosted(setup.macKey)) + (fromCode && !(error instanceof InvalidCode) ? ' Retrying automatically.' : ''));
    }
  }, [onMac]);

  useEffect(() => {
    if (!appAddress || !withMac) return;
    let controller: AbortController, retry: ReturnType<typeof setTimeout>;
    const listen = async (delay = 5000) => {
      controller?.abort();
      clearTimeout(retry);
      controller = new AbortController();
      const { signal } = controller;
      try {
        const setup = await waitForMac(signal, value => { show(value); setNote(''); });
        if (signal.aborted) return;
        show(undefined);
        if (!setup) return void listen();
        if (!taken.current) await finish(setup, true);
      } catch (error) {
        if (signal.aborted) return;
        delay = 5000;
        show(current => current && current.expires * 1000 > Date.now() ? current : undefined);
        setNote(error instanceof TypeError ? 'Waiting for a connection…' : failureOf(error));
      }
      if (!signal.aborted) retry = setTimeout(() => listen(Math.min(600_000, delay * 2)), delay);
    };
    listen();
    const active = AppState.addEventListener('change', state => { if (state === 'active' && !taken.current) listen(); });
    return () => { controller.abort(); clearTimeout(retry); active.remove(); };
  }, [finish, withMac]);

  const take = useCallback((value: string): boolean => {
    const setup = inviteOf(value)?.setup ?? setupOfLink(value);
    if (!setup || taken.current) return false;
    void finish(setup);
    return true;
  }, [finish]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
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
    else setNote('Allow camera access in Settings or paste your invite.');
  };

  const said = note !== '' && <Text accessibilityLiveRegion="polite" style={{ color: t.soft, fontSize: 15, lineHeight: 21 }}>{note}</Text>;
  const macCard = (
    <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 25, letterSpacing: -0.5, fontWeight: '700' }}>Pair with your Mac</Text>
      {message && <Text style={{ color: t.soft, fontSize: 16, lineHeight: 22 }}>Paste the message into your coding agent, or open the link for Terminal.</Text>}
      {message ? <Send key={message.url} {...message} copy /> : !appAddress ?
        <Text style={{ color: t.bad }}>Check the company’s app address.</Text> :
        !note && <View style={{ alignItems: 'center' }}><Juggle size={10} /></View>}
      {message && <Text style={{ color: t.soft, fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
        {message.legacy && 'Older relay · 10 minutes only\n'}
        One use · Expires {deadline(message.expires)}
        {'\n'}Reopen Coconuts by then to finish pairing.
      </Text>}
      {said}
    </View>
  );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.ground }} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 16, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }}>
      <View style={{ width: '100%', maxWidth: 438, alignSelf: 'center', gap: 16 }}>
        <Brand />
        {START ? <Start device={THIS} onMac={onStart} /> : macCard}
        <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
          <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 18, fontWeight: '600' }}>Have an invite?</Text>
          {scanning ? <>
            <View style={{ height: 280, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000000' }}>
              <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (!take(data)) setNote('This is not a Coconuts invite.'); }} />
            </View>
            <Button text="Cancel" onPress={() => setScanning(false)} secondary />
          </> : <Button text="Scan the QR code" onPress={scan} secondary />}
          <TextInput
            value={link} onChangeText={pasted} placeholder="Or paste a pairing link" placeholderTextColor={t.soft} autoCapitalize="none" autoCorrect={false}
            style={{ backgroundColor: t.ground, color: t.ink, borderRadius: 16, padding: 14, fontSize: 16 }}
          />
          {!withMac && said}
        </View>
        {START && (withMac ? macCard : (
          <Pressable testID="pair-mac" accessibilityRole="button" onPress={() => openMac(true)} style={({ pressed }) => ({ alignSelf: 'center', padding: 10, opacity: pressed ? 0.65 : 1 })}>
            <Text style={{ color: t.soft, fontSize: 15 }}>Pair with a Mac</Text>
          </Pressable>
        ))}
      </View>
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

function Tiles({ tiles, size }: { tiles: Tile[]; size?: Size }) {
  const whole = !size;
  const small = size === 'small';
  const large = size === 'large';
  const t = useTheme();
  const numbers = tiles.filter((tile) => tile.kind !== 'list');
  const lists = tiles.filter((tile) => tile.kind === 'list' && (whole || !numbers.length || (tile.rows ?? []).length > 0));
  const primary = numbers.length === 1 || numbers[0]?.kind === 'hero';
  const medium = size === 'medium';
  return (
    <View style={{ gap: 14 }}>
      {numbers.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 }}>
        {(whole ? numbers : numbers.slice(0, small ? 1 : large ? 6 : 2)).map((tile, i) => (
          <View key={tile.id} style={{ width: small || numbers.length === 1 || (!medium && primary && i === 0) ? '100%' : '50%', paddingRight: small ? 0 : 8 }}>
            <Text numberOfLines={whole ? undefined : 2} adjustsFontSizeToFit minimumFontScale={0.6}
              style={{ color: toneOf(t, tile.tone), fontSize: small ? 27 : medium && numbers.length > 1 ? 25 : primary && i === 0 ? (large ? 44 : 34) : 24, fontWeight: '700' }}>
              {tile.value ?? '—'}<Text style={{ fontSize: 14, fontWeight: '500', color: t.soft }}>{tile.unit ? ` ${tile.unit}` : ''}</Text>
            </Text>
            <Text numberOfLines={2} style={{ color: t.soft, fontSize: 13 }}>{tile.label}</Text>
            {(whole || large) && tile.note && <Text style={{ color: t.soft, fontSize: 13, marginTop: 3 }}>{tile.note}</Text>}
            {tile.delta && <Text numberOfLines={small || medium ? 1 : undefined} style={{ color: tile.delta.up ? t.good : t.bad, fontSize: 13 }}>{tile.delta.rise ? '↑' : '↓'} {tile.delta.text}</Text>}
            {tile.kind === 'hero' && i === 0 && (tile.bars ?? []).some((bar) => bar > 0) && <Bars bars={tile.bars ?? []} />}
          </View>
        ))}
      </View>}
      {(whole ? lists : lists.slice(0, numbers.length && !large ? 0 : 1)).map((tile) => (
        <View key={tile.id} style={{ gap: 6 }}>
          <Text style={{ color: t.soft, fontSize: 13, fontWeight: '600' }}>{tile.label}{tile.count ? ` · ${tile.count}` : ''}</Text>
          {(tile.rows ?? []).length === 0 && <Text style={{ color: t.soft, fontSize: 15 }}>{tile.empty ?? 'Nothing yet'}</Text>}
          {(tile.rows ?? []).slice(0, whole ? 12 : large ? 6 : small ? 2 : 3).map((row, i) => (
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

const Connection = React.createContext<Mac | null>(null);

// The Mac draws a picture of a page. With no Mac, this device draws the page itself.
function Picture({ session, whole }: { session: Session; whole: boolean }) {
  const size = whole ? 'large' : session.size ?? 'medium';
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const mac = React.useContext(Connection)!;
  const frame = `${session.id}/${size}/${dark}`;
  const [picture, setPicture] = useState<{ frame: string; found: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let going = true;
    setFailed(false);
    (mac.hosted ? pageOf(mac, session.id) : pictureOf(mac, session, size, dark, Math.max(2, widgetScale()))).then((found) => {
      if (going) setPicture({ frame, found });
    }).catch(() => { if (going) setFailed(true); });
    return () => { going = false; };
  }, [mac, frame, session.as_of]);
  if (failed) return <Text style={{ color: t.soft, fontSize: 15 }}>{(!whole && session.line) || 'Picture unavailable'}</Text>;
  return (
    <View testID={`picture-${session.id}`} style={{ aspectRatio: size === 'small' ? 1 : size === 'large' ? 364 / 382 : 364 / 170, borderRadius: 14, overflow: 'hidden', backgroundColor: t.faint }}>
      {picture?.frame === frame && (mac.hosted ? <Page html={picture.found} dark={dark} title={session.title} />
        : <Image source={{ uri: picture.found }} fadeDuration={0} resizeMode="cover" style={{ width: '100%', height: '100%' }} />)}
    </View>
  );
}

function Working() {
  const t = useTheme();
  return <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <Juggle size={7} /><Text style={{ color: t.soft, fontSize: 15, flexShrink: 1 }}>Working…</Text>
  </View>;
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
  const enabled = drag.enabled;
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
  const small = session.size === 'small';
  const large = session.size === 'large';
  const answered = !!(session.line || session.display || session.picture);
  const foot = [answered && session.state === 'working' ? 'Working…' : '', session.by?.name, ago(session.as_of)].filter(Boolean).join(' · ');
  return (
    <GestureDetector gesture={pan} {...web}>
    <Animated.View layout={settle}
      ref={(view: HostInstance | null) => { if (view) drag.views.set(id, view); else drag.views.delete(id); }}
      style={[{
        flexGrow: 1, zIndex: lifted ? 10 : 0, elevation: lifted ? 10 : 0, borderRadius: 24,
        shadowColor: '#000000', shadowOpacity: lifted ? 0.25 : 0, shadowRadius: 16, shadowOffset: { width: 0, height: 8 },
      }, movement]}
    >
    <Pressable
      testID={`widget-${session.id}`} onPressIn={() => { held.current = false; }}
      onPress={() => { if (!held.current) onOpen(); }}
      onLongPress={() => { if (!enabled) drag.hold(session); }}
      accessibilityRole="button" accessibilityHint="Hold to arrange this widget"
      style={({ pressed }) => ({ flexGrow: 1, minHeight: large ? 310 : small ? 152 : 162,
        backgroundColor: t.card, borderRadius: 24, padding: small ? 14 : 18, gap: small ? 8 : 10, opacity: pressed && !lifted ? 0.7 : 1 })}
    >
      <Text numberOfLines={answered ? 2 : 5} style={{ color: id === 'top-priority' ? t.bad : answered ? t.soft : t.ink, fontSize: answered ? 13 : 17, fontWeight: '600', lineHeight: answered ? 17 : 22 }}>{session.title}</Text>
      <View style={{ flexGrow: 1, justifyContent: 'center', gap: 10 }}>
        {!answered && session.state === 'working' ? <Working /> : <Display session={session} whole={false} />}
      </View>
      {foot !== '' && <Text numberOfLines={2} style={{ color: t.soft, fontSize: 12 }}>{foot}</Text>}
    </Pressable>
    </Animated.View>
    </GestureDetector>
  );
}

function Display({ session, whole }: { session: Session; whole: boolean }) {
  const t = useTheme();
  const { display, picture, line, state, reason } = session;
  return (
    <>
      {display && <Tiles tiles={display.tiles} size={whole ? undefined : session.size ?? 'medium'} />}
      {picture && <Picture session={session} whole={whole} />}
      {!!line && (whole || session.size === 'large' || (!picture && !display)) && (
        <Text selectable={whole} numberOfLines={whole ? undefined : session.size === 'small' ? 3 : 8} style={{ color: t.ink, fontSize: whole ? 18 : 16, lineHeight: whole ? 25 : 22 }}>{line}</Text>
      )}
      {state === 'failed' && <Text style={{ color: t.bad, fontSize: 15 }}>{reason || 'The last update failed.'}</Text>}
    </>
  );
}

function Grid({ sessions, onOpen, drag, onEmpty }: {
  sessions: Session[]; onOpen: (session: Session) => void; drag: Drag; onEmpty: () => void;
}) {
  let second = false;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -6 }}>
      <Pressable accessible={false} onLongPress={onEmpty} style={{ position: 'absolute', inset: 0 }} />
      {sessions.map((session, i) => {
        const small = session.size === 'small';
        const right = small && second;
        second = small && !right && sessions[i + 1]?.size === 'small';
        return (
          <Animated.View key={session.id} layout={settle} style={{ width: small ? '50%' : '100%', padding: 6,
            marginTop: right ? 16 : 0, marginBottom: second ? 16 : 0, zIndex: drag.lifted === session.id ? 10 : 0 }}>
            <Widget session={session} onOpen={() => onOpen(session)} drag={drag} />
          </Animated.View>
        );
      })}
    </View>
  );
}

interface Choice { text: string; bad?: boolean; onPress: () => void }
interface MenuOf { title: string; note?: string; strong?: boolean; choices: Choice[]; body?: React.ReactNode; sizing?: { size: Size; change: (size: Size) => void } }
const MAKE = 'Make widgets in Claude Code or Codex';
const noSelect = Platform.OS === 'web' ? { userSelect: 'none', WebkitTouchCallout: 'none' } as const : {};

const HOME = 'Add to Home Screen';

function HomeSteps({ title, request }: { title: string; request?: Promise<boolean> }) {
  const t = useTheme();
  const [offered, setOffered] = useState(false);
  useEffect(() => { request?.then(setOffered); }, [request]);
  const web = Platform.OS === 'web';
  const ios = Platform.OS === 'ios' || web && /iPhone|iPad|iPod/.test(navigator.userAgent);
  const android = Platform.OS === 'android' || web && /Android/.test(navigator.userAgent);
  const line = { color: t.ink, fontSize: 16, lineHeight: 23 };
  const steps = (name: string, lines: string[]) => (
    <View style={{ gap: 10 }}>
      <Text style={{ ...line, fontWeight: '700' }}>{name}</Text>
      {lines.map((words, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
          <Text style={{ ...line, color: t.soft }}>{i + 1}.</Text>
          <Text style={{ ...line, flex: 1 }}>{words}</Text>
        </View>
      ))}
    </View>
  );
  return (
    <View testID="home-steps" style={{ gap: 16 }}>
      {web && <Text style={line}>First, open the paired Coconuts app on your phone.</Text>}
      {!android && steps('iPhone or iPad', [
        'Hold an empty spot on your Home Screen. Tap Edit, then Add Widget.',
        'Find Coconuts, choose a size and tap Add Widget.',
        `${offered ? 'If needed, hold' : 'Hold'} the widget, tap Edit Widget and set Shows to “${title}”.`,
      ])}
      {!ios && steps('Android', offered ? [
        `Confirm the launcher’s request to add “${title}”.`,
        'Hold the widget to resize it or change what it shows.',
      ] : [
        'Hold an empty spot on your Home Screen and tap Widgets.',
        `Find Coconuts, drag it into place and choose “${title}”.`,
      ])}
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 21 }}>Choose “First on my bento” to follow the order you set in Coconuts.</Text>
    </View>
  );
}

function Menu({ menu, onClose }: { menu: MenuOf | null; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal visible={menu !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' }}>
        <Pressable testID="menu-close" accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ flex: 1 }} />
        {menu !== null && (
          <View style={{ backgroundColor: t.ground, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 12, paddingBottom: insets.bottom + 12, gap: 8,
            width: '100%', maxWidth: 488, maxHeight: height - insets.top, alignSelf: 'center' }}>
            <View style={{ padding: 10, gap: 4 }}>
              <Text numberOfLines={2} style={{ color: t.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' }}>{menu.title}</Text>
              {menu.note !== undefined && menu.note !== '' && <Text testID="menu-note" style={menu.strong ? { color: t.ink, fontSize: 15, lineHeight: 21, textAlign: 'center', paddingTop: 4 } : { color: t.soft, fontSize: 13, textAlign: 'center' }}>{menu.note}</Text>}
            </View>
            {menu.sizing && (
              <View accessibilityLabel="Widget size" style={{ flexDirection: 'row', gap: 8 }}>
                {SIZES.map((size) => {
                  const selected = size === menu.sizing?.size;
                  const color = selected ? t.onMine : t.ink;
                  return (
                    <Pressable key={size} testID={`resize-${size}`} accessibilityRole="button" accessibilityState={{ selected }}
                      onPress={() => { onClose(); menu.sizing?.change(size); }}
                      style={({ pressed }) => ({ flex: 1, borderRadius: 18, backgroundColor: selected ? t.mine : t.card,
                        alignItems: 'center', gap: 6, paddingVertical: 12, opacity: pressed ? 0.7 : 1 })}>
                      <View style={{ height: 24, justifyContent: 'center' }}>
                        <View style={{ borderRadius: 5, borderWidth: 2, borderColor: color,
                          width: size === 'small' ? 14 : 26, height: size === 'large' ? 24 : 14 }} />
                      </View>
                      <Text style={{ color, fontSize: 15, fontWeight: '600' }}>{size[0].toUpperCase() + size.slice(1)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            {menu.body && <ScrollView style={{ maxHeight: Math.max(120, height - insets.top - insets.bottom - 144), backgroundColor: t.card, borderRadius: 18 }} contentContainerStyle={{ padding: 18 }}>{menu.body}</ScrollView>}
            {menu.body && <Pressable accessibilityRole="button" onPress={onClose} style={{ alignItems: 'center', padding: 12 }}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Done</Text>
            </Pressable>}
            {menu.choices.length > 0 && <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>{menu.choices.map((choice, index) => (
              <Pressable key={index} accessibilityRole="button" testID={`menu-${choice.text}`} onPress={() => { onClose(); choice.onPress(); }} style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 18, padding: 16, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
                <Text style={{ color: choice.bad ? t.bad : t.ink, fontSize: 17, fontWeight: '600' }}>{choice.text}</Text>
              </Pressable>
            ))}</ScrollView>}
          </View>
        )}
      </View>
    </Modal>
  );
}

function Expanded({ mac, bento, session: opened, onAdd, onClose }: {
  mac: Mac; bento: Bento; session: Session; onAdd: () => void; onClose: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [detail, setDetail] = useState(opened);
  const listed = bento.sessions.find((s) => s.id === opened.id);
  const session = listed ?? detail;
  const { id, title, state, by } = session;
  const updated = session.shown_at === undefined ? session.as_of : session.shown_at;
  const asked = [...new Set([session.question, ...(detail.history ?? []).map((item) => item.question)].filter(Boolean))];
  const time = updated && new Date(updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  useEffect(() => {
    if (!by) return;
    let current = true;
    loadSession(mac, id).then((found) => { if (current) setDetail(found); }).catch(() => undefined);
    return () => { current = false; };
  }, [mac, id, by?.member, listed?.state, listed?.as_of, listed ? null : bento]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.ground }}
      contentContainerStyle={{ width: '100%', maxWidth: 720, alignSelf: 'center', padding: 16, paddingTop: Platform.OS === 'ios' ? 20 : insets.top + 18, gap: 18, paddingBottom: insets.bottom + 20 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingHorizontal: 4 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: t.ink, fontSize: 27, fontWeight: '700' }}>{title}</Text>
        <Pressable testID="session-close" accessibilityRole="button" accessibilityLabel="Close widget" onPress={onClose} hitSlop={10}
          style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: t.faint, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: t.soft, fontSize: 16, fontWeight: '700' }}>✕</Text>
        </Pressable>
      </View>
      <View testID="full-widget" style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 16 }}>
        <Display session={session} whole />
        {state === 'working' && <Working />}
        {session.url && <Pressable onPress={() => Linking.openURL(session.url!)}><Text style={{ color: t.ink, fontSize: 16 }}>Open on GitHub ↗</Text></Pressable>}
        <View style={{ borderTopColor: t.faint, borderTopWidth: 1, paddingTop: 14, gap: 5 }}>
          <Text style={{ color: t.soft, fontSize: 14 }}>{time ? `Updated ${time}` : 'No update yet'}</Text>
          <Text style={{ color: t.soft, fontSize: 14 }}>{by ? `Asked by ${by.name}` : bento.company}</Text>
        </View>
        {session.pinned && [['Vision', bento.vision], ['Values', bento.values]].map(([label, words]) => words ? (
          <View key={label} style={{ gap: 5 }}>
            <Text accessibilityRole="header" style={{ color: t.soft, fontSize: 14, fontWeight: '600' }}>{label}</Text>
            <Text selectable style={{ color: t.ink, fontSize: 16, lineHeight: 23 }}>{words}</Text>
          </View>
        ) : null)}
      </View>
      {!session.pinned && (!listed || bento.of.id !== bento.me.id) && (
        <Pressable accessibilityRole="button" onPress={onAdd} style={{ backgroundColor: t.mine, borderRadius: 24, padding: 14, alignItems: 'center' }}>
          <Text style={{ color: t.onMine, fontSize: 16, fontWeight: '600' }}>Add to my bento</Text>
        </Pressable>
      )}
      {asked.length > 0 && (
        <View testID="questions" style={{ paddingHorizontal: 6, gap: 8 }}>
          <Text style={{ color: t.soft, fontSize: 14, fontWeight: '600' }}>What was asked</Text>
          {asked.map((words, index) => <Text key={index} selectable style={{ color: t.ink, fontSize: 15, lineHeight: 21 }}>{words}</Text>)}
        </View>
      )}
    </ScrollView>
  );
}

function Home({ mac, fresh = false, onUnpaired }: { mac: Mac; fresh?: boolean; onUnpaired: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [company, setCompany] = useState<Bento | null>(null);
  const [bento, setBento] = useState<Bento | null>(null);
  const visited = useRef(new Map<string | null, Bento>()).current;
  const [member, setMember] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState<Session | null>(null);
  const [change, setChange] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [menu, setMenu] = useState<MenuOf | null>(null);
  const [nudge, setNudge] = useState(fresh);

  const openSession = useCallback((session: Session) => {
    const active = session.active;
    setMenu(null);
    if (!active) return setOpen(session);
    const show = (id: string) => loadSession(mac, id).then(setOpen).catch((error) => setFailure(failureOf(error, mac.hosted)));
    if (active.length === 1) return show(active[0].id);
    setOpen(null);
    setMenu({ title: session.title, note: active.length ? '' : session.line,
      choices: active.map((item) => ({ text: item.title, onPress: () => show(item.id) })) });
  }, [mac]);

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
      setFailure(failureOf(error, mac.hosted));
      return;
    }
    onUnpaired();
  }, [mac, onUnpaired]);

  // Reading another member records a view on the Mac. Cache only the people we actually visit.
  const select = (id: string | null) => {
    if (!company || request.current < 0 || id === member) return;
    request.current++;
    setMember(id);
    setFailure('');
    const saved = visited.get(id);
    setBento(saved && (id === null || (saved.viewUntil ?? 0) > Date.now()) ? saved : null);
  };

  const read = useCallback(async () => {
    if (request.current < 0) return;
    const current = ++request.current;
    try {
      const found = await loadBento(mac, member);
      if (current !== request.current) return;
      const ids = new Set<string | null>([null, ...found.people.map((p) => p.id)]);
      for (const id of visited.keys()) if (!ids.has(id)) visited.delete(id);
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
      if (homeScreen && found.of.id !== found.me.id) {
        loadBento(mac, null).then((own) => {
          if (current === request.current) return publish(mac, own, homeScreen, widgetScale());
        }).catch(() => undefined);
      } else publish(mac, found, homeScreen, widgetScale()).catch(() => undefined);
    } catch (error) {
      if (current !== request.current) return;
      if (error instanceof Unpaired) disconnect();
      else {
        if (member !== null) {
          if ((error as { status?: number }).status === 404) setMember(null);
          visited.delete(member);
          setBento(null);
          setOpen(null);
          setMenu(null);
        }
        setFailure(failureOf(error, mac.hosted));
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
      let cursor = 0, delay = 300;
      while (going) {
        try {
          const next = await mac.changes(cursor);
          if (next !== cursor && going) changed();
          cursor = next;
          delay = 300;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay = Math.min(delay * 2, 3000);
          if (going) changed();
        }
      }
    })();
    const heard = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        mac.close();
        register(mac, undefined, true).catch(() => undefined);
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
      setMember(null);
      setBento(visited.get(null) ?? null);
      changed();
    };
    const tap = onTap((id) => take(({ sessions }) => sessions.find((s) => s.id === id)));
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

  const connect = () => setMenu({ title: CONNECT, choices: [],
    body: mac.hosted ? <Connector /> : <Connect mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> });
  const held = useRef(false);
  const addDevice = () => setMenu({ title: DEVICE, choices: [], body: <Device mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> });
  const leave = () => void leaving(mac).then((note) => setMenu({ title: LEAVE + '?', note, strong: true, choices: [
    { text: LEAVE, bad: true, onPress: disconnect }, { text: 'Cancel', onPress: () => undefined },
  ] }));
  const deviceMenu = () => setMenu(mac.hosted ? { title: mac.name, note: build(), choices: [
    { text: CONNECT, onPress: connect },
    { text: PEOPLE, onPress: () => setMenu({ title: PEOPLE, choices: [], body: <People mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> }) },
    { text: DEVICE, onPress: addDevice }, { text: LEAVE, bad: true, onPress: leave },
  ] } : { title: MAKE, note: [mac.name, build()].filter(Boolean).join(' · '), choices: [
    { text: CONNECT, onPress: connect }, { text: 'Unpair this phone', bad: true, onPress: disconnect },
  ] });

  const mine = bento === null || bento.of.id === bento.me.id;
  const act = (work: Promise<unknown>): void => {
    work.then(changed).catch((error) => setMenu({ title: 'Not done', note: failureOf(error, mac.hosted), choices: [] }));
  };
  const addHere = (id: string) => {
    setOpen(null);
    act(add(mac, id).then(() => select(null)));
  };
  const [saving, setSaving] = useState(false);
  const saveLayout = (sessions: Session[], saved: Promise<unknown>) => {
    if (!bento) return;
    setBento({ ...bento, sessions });
    setSaving(true);
    act(saved.finally(() => setSaving(false)));
  };
  const hold = (session: Session): void => {
    if (!bento || (!mine && session.pinned)) return;
    const sizing = mine ? { size: session.size ?? 'medium', change: (size: Size) => {
      haptic();
      saveLayout(bento.sessions.map((s) => s.id === session.id ? { ...s, size } : s), resize(mac, session.id, size));
    } } : undefined;
    setMenu({ title: session.title, sizing, choices: mine ? [
      { text: HOME, onPress: () => setMenu({ title: HOME, choices: [],
        body: <HomeSteps title={session.title} request={homeScreen?.pin?.(session.id).catch(() => false)} /> }) },
      { text: 'Move to the top', onPress: () => act(toTop(mac, bento, session.id)) },
      ...(session.pinned ? [] : [{ text: 'Remove from my bento', bad: true, onPress: () => act(remove(mac, session.id)) }]),
    ] : [{ text: 'Add to my bento', onPress: () => addHere(session.id) }] });
  };

  const drag = useDrag(!saving && mine && !!bento, (id, to) => {
    if (!bento) return;
    const order = moved(bento.sessions.map((s) => s.id), id, to);
    const byId = new Map(bento.sessions.map((s) => [s.id, s]));
    saveLayout(order.map((one) => byId.get(one) as Session), putOrder(mac, order));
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

  const chips = company !== null && company.people.length > 0 && (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={mac.hosted && { flex: 1 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 6 }}>
      {[company.me, ...company.people].map((person) => {
        const chosen = person.id === (member ?? company.me.id);
        return (
          <Pressable key={person.id} testID={`person-${person.name}`} onPress={() => select(person.id === company.me.id ? null : person.id)} style={{ backgroundColor: chosen ? t.mine : t.card, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 }}>
            <Text style={{ color: chosen ? t.onMine : t.ink, fontSize: 15, fontWeight: '600' }}>{person.id === company.me.id ? 'You' : person.name}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
  const idle = mine && member === null && !open && !menu && !pulling && !drag.lifted;
  const cancelUpdate = useUpdates(idle ? bento : null);
  return (
    <Connection.Provider value={mac}>
      <View onTouchStart={cancelUpdate} style={{ flex: 1, backgroundColor: t.ground }}>
      {failure !== '' && (
        <Pressable testID="band" onPress={changed} style={{ backgroundColor: '#d70015', paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: 18 }}>
          <Text numberOfLines={1} style={{ color: '#ffffff', fontSize: 15 }}>
            <Text style={{ fontWeight: '700' }}>Not connected</Text>{`  ${failure}`}
          </Text>
        </Pressable>
      )}
      <Animated.ScrollView
        ref={drag.scroller} scrollEnabled={drag.lifted === null} scrollEventThrottle={16}
        onScroll={drag.onScroll}
        onContentSizeChange={(_, h) => { drag.content.value = h; }}
        onLayout={(e) => { drag.viewport.value = e.nativeEvent.layout.height; }}
        style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, padding: 12, paddingTop: failure !== '' ? 12 : insets.top + 12, gap: 14, width: '100%', maxWidth: 720, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={refresh} />}
      >
        {mac.hosted ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {chips || <Text numberOfLines={1} style={{ flex: 1, color: t.soft, fontSize: 15, fontWeight: '600', paddingHorizontal: 6 }}>{mac.name}</Text>}
            <Pressable testID="company-menu" accessibilityRole="button" accessibilityLabel="Company and devices" hitSlop={6} onPress={deviceMenu}
              style={({ pressed }) => ({ width: 36, height: 36, borderRadius: 18, backgroundColor: t.card, flexDirection: 'row', gap: 3, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.65 : 1 })}>
              {[0, 1, 2].map((dot) => <View key={dot} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: t.soft }} />)}
            </Pressable>
          </View>
        ) : chips}
        {nudge && mac.hosted && mine && bento !== null && (
          <View testID="nudge" style={{ backgroundColor: t.card, borderRadius: 24, padding: 16, gap: 12 }}>
            <Text style={{ color: t.ink, fontSize: 15, lineHeight: 21 }}>{mac.name} is only on this device. Add a second one, so you cannot lose it.</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}><Button text={DEVICE} onPress={() => { setNudge(false); addDevice(); }} secondary /></View>
              <Pressable accessibilityRole="button" onPress={() => setNudge(false)} style={({ pressed }) => ({ padding: 12, opacity: pressed ? 0.65 : 1 })}>
                <Text style={{ color: t.soft, fontSize: 15, fontWeight: '600' }}>Later</Text>
              </Pressable>
            </View>
          </View>
        )}
        {bento === null && failure === '' && <Juggle fill />}
        {!mine && bento !== null && bento.sessions.length === 0 && (
          <Text style={{ color: t.soft, fontSize: 17, paddingHorizontal: 6, paddingTop: 30 }}>{`${bento.of.name} has nothing here yet.`}</Text>
        )}
        {bento !== null && <Grid key={bento.of.id} sessions={bento.sessions} onOpen={openSession} drag={drag} onEmpty={deviceMenu} />}
        <Pressable testID="space" accessibilityLabel="This phone" style={{ flexGrow: 1, minHeight: 96 + insets.bottom, ...noSelect }}
          onLongPress={() => { if (Platform.OS === 'web') held.current = true; else deviceMenu(); }}
          onPressOut={() => { if (held.current) deviceMenu(); held.current = false; }} />
      </Animated.ScrollView>
      {bento && mine && bento.sessions.every((s) => s.pinned) && (
        <View style={{ paddingBottom: insets.bottom + 12, paddingHorizontal: 16, paddingTop: 12, gap: 12, alignItems: 'center' }}>
          <Text style={{ color: t.soft, fontSize: 15, textAlign: 'center' }}>{MAKE}</Text>
          <Pressable accessibilityRole="button" onPress={connect} style={({ pressed }) => ({ backgroundColor: t.mine,
            borderRadius: 24, paddingVertical: 14, paddingHorizontal: 20, opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ color: t.onMine, fontSize: 16, fontWeight: '600', textAlign: 'center' }}>{CONNECT}</Text>
          </Pressable>
        </View>
      )}
      <Menu menu={menu} onClose={() => setMenu(null)} />
      <Modal visible={open !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(null)}>
        {open !== null && bento !== null && (
          <SafeAreaProvider>
            <Expanded key={open.id} mac={mac} bento={bento} session={open} onAdd={() => addHere(open.id)} onClose={() => setOpen(null)} />
          </SafeAreaProvider>
        )}
      </Modal>
      </View>
    </Connection.Provider>
  );
}

function Root() {
  const t = useTheme();
  const invite = useInvite();
  const [mac, setMac] = useState<Mac | null | undefined>(undefined);
  const [fresh, setFresh] = useState(false);
  const started = useCallback((made: Mac) => { setFresh(true); setMac(made); }, []);
  useEffect(() => {
    const restore = () => savedMac().then(setMac);
    restore();
    if (Platform.OS !== 'web') return;
    const changed = (event: StorageEvent) => { if (event.key === SAVED) restore(); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  const scheduling = useRef(Promise.resolve());
  useEffect(() => {
    if (mac === undefined) return;
    scheduling.current = scheduling.current.then(() => scheduleWidgets(mac !== null)).catch(() => undefined);
    // Retry on each unpaired launch if the previous widget write failed.
    if (mac === null) clearWidgets(homeScreen).catch(() => undefined);
  }, [mac]);
  if (mac === undefined) return <View style={{ flex: 1, backgroundColor: t.ground }} />;
  if (invite.approval) return <Approval key={invite.approval} request={invite.approval} mac={mac} close={invite.close}
    pair={<Pair onMac={setMac} onStart={started} />} loading={<Juggle size={12} />} />;
  if (invite.url) return <Invite key={invite.url} url={invite.url} mac={mac} onMac={setMac} onClose={invite.close} />;
  if (mac === null) {
    return RELAY === ''
      ? <View style={{ flex: 1, backgroundColor: t.ground, padding: 28, justifyContent: 'center' }}><Text style={{ color: t.soft, fontSize: 17 }}>{START ? 'This build has no server, so it reaches no company.' : 'This build has no company, so it reaches no Mac.'}</Text></View>
      : <Pair onMac={setMac} onStart={started} />;
  }
  return <Home mac={mac} fresh={fresh} onUnpaired={() => { setFresh(false); setMac(null); }} />;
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
