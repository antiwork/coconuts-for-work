import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState, BackHandler, Dimensions, Image, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View,
  useColorScheme, useWindowDimensions, type HostInstance,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { GestureDetector, GestureHandlerRootView, useCompetingGestures, usePanGesture, type PanGestureConfig } from 'react-native-gesture-handler';
import Animated, { LinearTransition, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle,
  useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { add, loadBento, loadSession, moved, pageOf, pictureOf, putOrder, remove, toTop, updated, type Bento, type Session, type Size, type Tile } from './lib/data';
import { RELAY, InvalidCode, Unpaired, appAddress, inviteOf, setupOfLink, type Mac } from './lib/mac';
import { Approval } from './lib/approval';
import { Brand, Button, CONNECT, Connect, Connector, Invite, Send, deadline, useInvite } from './lib/invite';
import { DEVICE, Device, HOSTED, LEAVE, INVITE, PEOPLE, People, SIGNIN, START, SignIn, Start, hostedFailure, leaving, signedIn } from './lib/hosted';
import { SAVED, forgetCode, kept, pair, savedMac, waitForMac, type Message } from './lib/store';
import { clearWidgets, idOfLink, publish } from './lib/home-screen';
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
// The Mac build is the iPhone app with Mac Catalyst (plugins/mac.js). Its widgets go on the desktop. expo-camera does
// not build for Mac Catalyst, so the Mac has no camera module and takes an invite as a pasted link.
const MAC = Platform.OS === 'ios' && Platform.isMacCatalyst;
const Camera = MAC ? null : require('expo-camera') as typeof import('expo-camera');
const noCamera = () => [null, async () => ({ granted: false })] as const;
const useCameraPermissions = Camera?.useCameraPermissions ?? noCamera;
const THIS = 'Coconuts on ' + (MAC ? 'Mac' : Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'the web');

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
  const [withMac, openMac] = useState(!HOSTED);
  useEffect(() => {
    if (HOSTED) kept('coconuts.code').then((saved) => { if (JSON.parse(saved ?? 'null')?.expires * 1000 > Date.now()) openMac(true); }).catch(() => undefined);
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
    if (Platform.OS === 'web') return void (signedIn && take(signedIn));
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
        {SIGNIN.length > 0 && <SignIn />}
        {START ? <Start device={THIS} onMac={onStart} /> : !HOSTED && macCard}
        <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
          <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 18, fontWeight: '600' }}>Have an invite?</Text>
          {scanning ? <>
            <View style={{ height: 280, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000000' }}>
              {Camera && <Camera.CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (!take(data)) setNote('This is not a Coconuts invite.'); }} />}
            </View>
            <Button text="Cancel" onPress={() => setScanning(false)} secondary />
          </> : Camera && <Button text="Scan the QR code" onPress={scan} secondary />}
          <TextInput
            value={link} onChangeText={pasted} placeholder="Or paste a pairing link" placeholderTextColor={t.soft} autoCapitalize="none" autoCorrect={false}
            style={{ backgroundColor: t.ground, color: t.ink, borderRadius: 16, padding: 14, fontSize: 16 }}
          />
          {!withMac && said}
        </View>
        {HOSTED && (withMac ? macCard : (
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
          {(tile.rows ?? []).slice(0, whole ? 25 : large ? 6 : small ? 2 : 3).map((row, i) => {
            const line = (
              <Text numberOfLines={whole ? 3 : 1} style={{ color: row.urgent ? t.bad : t.ink, fontSize: 15 }}>
                {row.title}<Text style={{ color: t.soft }}>{row.detail ? `  ${row.detail}` : ''}{whole && row.url ? '  ↗' : ''}</Text>
              </Text>
            );
            // In the expanded widget a row shows its note, and a row with an address opens it.
            if (!whole) return <View key={i}>{line}</View>;
            const body = <>{line}{!!row.note && <Text numberOfLines={4} style={{ color: t.soft, fontSize: 13, marginTop: 2 }}>{row.note}</Text>}</>;
            return row.url
              ? <Pressable key={i} testID={`row-${tile.id}-${i}`} accessibilityRole="link" accessibilityLabel={[row.title, row.detail, row.note, 'Opens the link.'].filter(Boolean).join('. ')}
                  onPress={() => { if (row.url!.startsWith('https://')) Linking.openURL(row.url!).catch(() => undefined); }}
                  style={({ pressed }) => ({ paddingVertical: 6, opacity: pressed ? 0.6 : 1 })}>{body}</Pressable>
              : <View key={i} style={{ paddingVertical: 6 }}>{body}</View>;
          })}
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
  const [swiped, swipe] = useState<string | null>(null);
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
    swipe(null);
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
  return { enabled, lifted, swiped, swipe, views, lift, finish, hold, scroller, onScroll, offset, content, viewport, start, finger, target };
}

const Connection = React.createContext<Mac | null>(null);

// The Mac draws a picture of a page. With no Mac, this device draws the page itself, at the same height on each screen.
function Picture({ session, whole }: { session: Session; whole: boolean }) {
  const size = whole || session.size === 'large' ? 'large' : 'medium';
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const mac = React.useContext(Connection)!;
  const height = size === 'large' ? 382 : 170;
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
    <View testID={`picture-${session.id}`} style={{ ...(mac.hosted ? { height } : { aspectRatio: 364 / height }), borderRadius: 14, overflow: 'hidden', backgroundColor: t.faint }}>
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

// A swipe to the left moves a widget this far and shows its button behind it, with a gap of 8.
const SWIPE = 112;

function Widget({ session, onOpen, onHome, drag }: { session: Session; onOpen: () => void; onHome: () => void; drag: Drag }) {
  const t = useTheme();
  const lifted = drag.lifted === session.id;
  const { id } = session;
  const { lift, finish, swipe, offset, start, finger, target } = drag;
  const swiped = drag.swiped === id;
  const held = useRef(false);
  const begin = () => {
    held.current = true;
    lift(id);
  };
  // The browser sends a click after a gesture. It is not a tap.
  const release = () => { setTimeout(() => { held.current = false; }, 100); };
  const end = (to: string, moved: boolean, canceled: boolean) => {
    release();
    finish(session, to, moved, canceled);
  };
  const enabled = drag.enabled;
  const reduced = useReducedMotion();
  // The detector sets these on mount. Gesture Handler reads the config again after a render.
  const web = { touchAction: 'pan-y', userSelect: 'none' } as const;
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
  const x = useSharedValue(0);
  const from = useSharedValue(0);
  // Another widget, a tap elsewhere or a lift closes this one.
  useEffect(() => { if (!swiped) x.value = withTiming(0, { duration: 180 }); }, [swiped, x]);
  const grab = () => {
    held.current = true;
    swipe(id);
  };
  const sideways: PanGestureConfig & typeof web = {
    touchAction: web.touchAction, userSelect: web.userSelect,
    activeOffsetX: swiped ? [-12, 12] : -12, failOffsetY: [-12, 12],
    onActivate: () => {
      'worklet';
      from.value = x.value;
      scheduleOnRN(grab);
    },
    onUpdate: (e) => {
      'worklet';
      x.value = Math.max(-SWIPE, Math.min(0, from.value + e.translationX));
    },
    onDeactivate: (e) => {
      'worklet';
      const stays = e.canceled ? from.value < 0 : x.value + e.velocityX * 0.1 < -SWIPE / 2;
      x.value = withTiming(stays ? -SWIPE : 0, { duration: 180 });
      if (!stays) scheduleOnRN(swipe, null);
      scheduleOnRN(release);
    },
  };
  const gesture = useCompetingGestures(pan, usePanGesture(sideways));
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const behind = useAnimatedStyle(() => ({ width: Math.max(0, -x.value - 8) }));
  const movement = useAnimatedStyle(() => ({
    opacity: target.value === id && !lifted ? 0.55 : 1,
    transform: [
      { translateX: lifted ? finger.value.dx : 0 },
      { translateY: lifted ? finger.value.dy + offset.value - start.value : 0 },
      { scale: withTiming(lifted && !reduced ? 1.035 : 1, { duration: 130 }) },
    ],
  }));
  const answered = !!(session.line || session.display || session.picture);
  return (
    <Animated.View layout={settle}
      ref={(view: HostInstance | null) => { if (view) drag.views.set(id, view); else drag.views.delete(id); }}
      style={[{
        zIndex: lifted ? 10 : 0, elevation: lifted ? 10 : 0, borderRadius: 24,
        shadowColor: '#000000', shadowOpacity: lifted ? 0.25 : 0, shadowRadius: 16, shadowOffset: { width: 0, height: 8 },
      }, movement]}
    >
    <Animated.View aria-hidden={!swiped} style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, borderRadius: 24, overflow: 'hidden', backgroundColor: t.mine }, behind]}>
      <Pressable testID={`home-${id}`} accessibilityRole="button" accessibilityLabel={`Add ${session.title} to ${PLACE}`} disabled={!swiped} onPress={onHome}
        style={({ pressed }) => ({ position: 'absolute', top: 0, right: 0, bottom: 0, width: SWIPE - 8, padding: 4, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ color: t.onMine, fontSize: 14, fontWeight: '600', lineHeight: 19, textAlign: 'center' }}>{`Add to\n${PLACE}`}</Text>
      </Pressable>
    </Animated.View>
    <GestureDetector gesture={gesture} {...web}>
    <Animated.View style={slide}>
    <Pressable
      testID={`widget-${session.id}`}
      onPress={() => { if (held.current) return; if (drag.swiped) swipe(null); else onOpen(); }}
      onLongPress={() => { if (!enabled) drag.hold(session); }}
      accessibilityRole="button" accessibilityHint="Hold to arrange this widget"
      accessibilityActions={[{ name: 'home', label: HOME }]} onAccessibilityAction={onHome}
      style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 24, padding: 18, gap: 10, opacity: pressed && !lifted ? 0.7 : 1 })}
    >
      <Text numberOfLines={answered ? 2 : 5} style={{ color: answered ? t.soft : t.ink, fontSize: answered ? 13 : 17, fontWeight: '600', lineHeight: answered ? 17 : 22 }}>{session.title}</Text>
      <View style={{ minHeight: 44, justifyContent: 'center', gap: 10 }}>
        {!answered && session.state === 'working' ? <Working /> : <Display session={session} whole={false} />}
      </View>
      <Text testID="updated" numberOfLines={1} style={{ color: t.soft, fontSize: 12, lineHeight: 16 }}>
        {session.state === 'working' ? (answered ? 'Refreshing…' : '') : updated(session)}
      </Text>
    </Pressable>
    </Animated.View>
    </GestureDetector>
    </Animated.View>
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

interface Choice { text: string; testID?: string; bad?: boolean; onPress: () => void }
interface MenuOf { title: string; note?: string; strong?: boolean; choices: Choice[]; body?: React.ReactNode }
const MAKE = 'Make widgets in Claude Code or Codex';
const noSelect = Platform.OS === 'web' ? { userSelect: 'none', WebkitTouchCallout: 'none' } as const : {};

const PLACE = MAC ? 'Desktop' : 'Home Screen';
const HOME = `Add to ${PLACE}`;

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
      {MAC && steps('Mac', [
        'Control-click the desktop and choose Edit Widgets.',
        'Find Coconuts, choose a size and drag it to the desktop or to Notification Center.',
        `${offered ? 'If needed, Control-click' : 'Control-click'} the widget, choose Edit “Coconuts” and set Shows to “${title}”.`,
      ])}
      {!android && !MAC && steps('iPhone or iPad', [
        'Hold an empty spot on your Home Screen. Tap Edit, then Add Widget.',
        'Find Coconuts, choose a size and tap Add Widget.',
        `${offered ? 'If needed, hold' : 'Hold'} the widget, tap Edit Widget and set Shows to “${title}”.`,
      ])}
      {!ios && !MAC && steps('Android', offered ? [
        `Confirm the launcher’s request to add “${title}”.`,
        'Hold the widget to resize it or change what it shows.',
      ] : [
        'Hold an empty spot on your Home Screen and tap Widgets.',
        `Find Coconuts, drag it into place and choose “${title}”.`,
      ])}
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 21 }}>Choose “First on my list” to follow the order you set in Coconuts.</Text>
    </View>
  );
}

function Menu({ menu, onClose }: { menu: MenuOf | null; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // On the web, a closed sheet gives the focus back to its button, and the browser scrolls to that button. This does it at
  // once. After a fade the list may have moved, and it would lose its place.
  if (Platform.OS === 'web' && menu === null) return null;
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
            {menu.body && <ScrollView style={{ maxHeight: Math.max(120, height - insets.top - insets.bottom - 144), backgroundColor: t.card, borderRadius: 18 }} contentContainerStyle={{ padding: 18 }}>{menu.body}</ScrollView>}
            {menu.body && <Pressable accessibilityRole="button" onPress={onClose} style={{ alignItems: 'center', padding: 12 }}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Done</Text>
            </Pressable>}
            {menu.choices.length > 0 && <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>{menu.choices.map((choice, index) => (
              <Pressable key={index} accessibilityRole="button" testID={choice.testID ?? `menu-${choice.text}`} onPress={() => { onClose(); choice.onPress(); }} style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 18, padding: 16, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
                <Text style={{ color: choice.bad ? t.bad : t.ink, fontSize: 17, fontWeight: '600' }}>{choice.text}</Text>
              </Pressable>
            ))}</ScrollView>}
          </View>
        )}
      </View>
    </Modal>
  );
}

function Expanded({ mac, bento, session: opened, onAdd, onHome, onClose }: {
  mac: Mac; bento: Bento; session: Session; onAdd: () => void; onHome: (session: Session) => void; onClose: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const still = useReducedMotion();
  const [detail, setDetail] = useState(opened);
  const listed = bento.sessions.find((s) => s.id === opened.id);
  const session = listed ?? detail;
  const { id, title, state, by } = session;
  const at = session.shown_at === undefined ? session.as_of : session.shown_at;
  const asked = [...new Set([session.question, ...(detail.history ?? []).map((item) => item.question)].filter(Boolean))];
  const time = at && new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const mine = !!listed || session.pinned;

  useEffect(() => {
    let current = true; // Also for a widget of the company itself: the server counts that a person opened one.
    loadSession(mac, id).then((found) => { if (current) setDetail(found); }).catch(() => undefined);
    return () => { current = false; };
  }, [mac, id, by?.member, listed?.state, listed?.as_of, listed ? null : bento]);

  // It comes in from the right and goes back there: the back control, the Android back button and the edge swipe.
  const x = useSharedValue(still ? 0 : width);
  useEffect(() => { x.value = withTiming(0, { duration: 220 }); }, [x]);
  const back = useCallback(() => {
    if (still) return onClose();
    x.value = withTiming(width, { duration: 180 }, () => {
      'worklet';
      scheduleOnRN(onClose);
    });
  }, [still, width, x, onClose]);
  useEffect(() => {
    const heard = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => heard.remove();
  }, [back]);
  const swipe = usePanGesture({
    hitSlop: { left: 0, width: 28 }, activeOffsetX: 12, failOffsetY: [-20, 20],
    onUpdate: (e) => {
      'worklet';
      x.value = Math.max(0, e.translationX);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && (e.translationX > width / 3 || e.velocityX > 600)) scheduleOnRN(back);
      else x.value = withTiming(0, { duration: 150 });
    },
  });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const column = { width: '100%', maxWidth: 720, alignSelf: 'center' } as const;
  const meta = { color: t.soft, fontSize: 14 };

  const screen = (
    <Animated.View style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.ground }, slide]}>
      <View style={{ ...column, paddingTop: insets.top + 4, paddingHorizontal: 8 }}>
        <Pressable testID="session-close" accessibilityRole="button" accessibilityLabel="Back to your widgets" onPress={back} hitSlop={8}
          style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 8, opacity: pressed ? 0.6 : 1 })}>
          <Text style={{ color: t.ink, fontSize: 30, lineHeight: 32, marginTop: -4 }}>‹</Text>
          <Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Widgets</Text>
        </Pressable>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ ...column, padding: 12, paddingTop: 4 }}>
        <View testID="full-widget" style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 16 }}>
          <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 22, fontWeight: '700' }}>{title}</Text>
          <Display session={session} whole />
          {state === 'working' && <Working />}
          {session.pinned && [['Vision', bento.vision], ['Values', bento.values]].map(([label, words]) => words ? (
            <View key={label} style={{ gap: 5 }}>
              <Text accessibilityRole="header" style={{ color: t.soft, fontSize: 14, fontWeight: '600' }}>{label}</Text>
              <Text selectable style={{ color: t.ink, fontSize: 16, lineHeight: 23 }}>{words}</Text>
            </View>
          ) : null)}
          <View style={{ borderTopColor: t.faint, borderTopWidth: 1, paddingTop: 14, gap: 5 }}>
            <Text style={meta}>{time ? `Updated ${time}` : 'No update yet'}</Text>
            <Text style={meta}>{by ? `Asked by ${by.name}` : bento.company}</Text>
            {asked.length > 0 && (
              <View testID="questions" style={{ gap: 5, paddingTop: 5 }}>
                {asked.map((words, index) => <Text key={index} selectable style={{ color: t.ink, fontSize: 15, lineHeight: 21 }}>{words}</Text>)}
              </View>
            )}
          </View>
        </View>
      </ScrollView>
      <View style={{ ...column, padding: 12, paddingBottom: insets.bottom + 12 }}>
        <Pressable accessibilityRole="button" onPress={mine ? () => onHome(session) : onAdd}
          style={({ pressed }) => ({ backgroundColor: t.mine, borderRadius: 24, padding: 14, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
          <Text style={{ color: t.onMine, fontSize: 16, fontWeight: '600' }}>{mine ? HOME : 'Add to my widgets'}</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
  return Platform.OS === 'ios' ? <GestureDetector gesture={swipe}>{screen}</GestureDetector> : screen;
}

function Home({ mac, fresh = false, onUnpaired }: { mac: Mac; fresh?: boolean; onUnpaired: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [bento, setBento] = useState<Bento | null>(null);
  const [failure, setFailure] = useState('');
  const [open, setOpen] = useState<Session | null>(null);
  const [change, setChange] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [menu, setMenu] = useState<MenuOf | null>(null);

  const openSession = useCallback((session: Session) => {
    setMenu(null);
    setOpen(session);
  }, []);
  const close = useCallback(() => setOpen(null), []);

  // The browser's back button returns from the expanded widget to the list.
  const expanded = open !== null;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const there = window.history.state?.widget === true;
    if (expanded && !there) window.history.pushState({ widget: true }, '');
    else if (!expanded && there) window.history.back();
  }, [expanded]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    window.addEventListener('popstate', close);
    return () => window.removeEventListener('popstate', close);
  }, [close]);

  // The id of a widget that a notification or a Home Screen widget asked for, until the next read opens it.
  const pending = useRef<string | null>(null);
  const changed = useCallback(() => setChange((n) => n + 1), []);
  // "Updated 5m ago" stays true while the app is open.
  useEffect(() => {
    const minute = setInterval(changed, 60_000);
    return () => clearInterval(minute);
  }, [changed]);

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

  const read = useCallback(async () => {
    if (request.current < 0) return;
    const current = ++request.current;
    try {
      const found = await loadBento(mac);
      if (current !== request.current) return;
      setBento(found);
      const id = pending.current;
      pending.current = null;
      if (id) {
        const target = found.sessions.find((s) => s.id === id);
        if (target) openSession(target);
        else loadSession(mac, id).then(setOpen).catch(() => undefined);
      }
      setFailure('');
      publish(mac, found, homeScreen, widgetScale()).catch(() => undefined);
    } catch (error) {
      if (current !== request.current) return;
      if (error instanceof Unpaired) disconnect();
      else setFailure(failureOf(error, mac.hosted));
    } finally {
      if (current === request.current) {
        needsRead.current = false;
        setPulling(false);
      }
    }
  }, [mac, disconnect, openSession]);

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
    // A notification and a Home Screen widget both open their widget on the refreshed list.
    const take = (id: string | null | undefined | false) => {
      if (!id) return;
      pending.current = id;
      changed();
    };
    const tap = onTap(take);
    const widget = (url: string | null | undefined) => take(url && idOfLink(url));
    Linking.getInitialURL().then(widget).catch(() => undefined);
    const heard = Linking.addEventListener('url', ({ url }) => widget(url));
    return () => {
      heard.remove();
      token();
      tap();
    };
  }, [mac, changed]);

  const connect = () => setMenu({ title: CONNECT, choices: [],
    body: mac.hosted ? <Connector /> : <Connect mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> });
  const held = useRef(false);
  const addDevice = () => setMenu({ title: DEVICE, choices: [], body: <Device mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> });
  const leave = () => void leaving(mac).then((note) => setMenu({ title: LEAVE + '?', note, strong: true, choices: [
    { text: LEAVE, bad: true, onPress: disconnect }, { text: 'Cancel', onPress: () => undefined },
  ] }));
  const deviceMenu = () => setMenu(mac.hosted ? { title: mac.name, note: build(), choices: [
    { text: CONNECT, onPress: connect },
    { text: INVITE, onPress: () => setMenu({ title: PEOPLE, choices: [], body: <People mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> }) },
    { text: DEVICE, onPress: addDevice }, { text: LEAVE, bad: true, onPress: leave },
  ] } : { title: MAKE, note: [mac.name, build()].filter(Boolean).join(' · '), choices: [
    { text: CONNECT, onPress: connect }, { text: 'Unpair this phone', bad: true, onPress: disconnect },
  ] });

  // Said after the start. The company would be lost with this device.
  const only = fresh && bento !== null;
  useEffect(() => {
    if (only) setMenu({ title: mac.name, strong: true, note: `${mac.name} is only on this device. Add a second one, so you cannot lose it.`,
      choices: [{ text: DEVICE, onPress: addDevice }, { text: 'Later', onPress: () => undefined }] });
  }, [only]);

  const act = (work: Promise<unknown>): void => {
    work.then(changed).catch((error) => setMenu({ title: 'Not done', note: failureOf(error, mac.hosted), choices: [] }));
  };
  const [saving, setSaving] = useState(false);
  const home = (session: Session) => setMenu({ title: HOME, choices: [],
    body: <HomeSteps title={session.title} request={homeScreen?.pin?.(session.id).catch(() => false)} /> });
  const hold = (session: Session): void => setMenu({ title: session.title, choices: [
    { text: HOME, onPress: () => home(session) },
    { text: 'Move to the top', onPress: () => { if (bento) act(toTop(mac, bento, session.id)); } },
    ...(session.pinned ? [] : [{ text: 'Remove from my widgets', testID: 'menu-Remove from my bento', bad: true, onPress: () => act(remove(mac, session.id)) }]),
  ] });

  const drag = useDrag(!saving && !!bento, (id, to) => {
    if (!bento) return;
    const order = moved(bento.sessions.map((s) => s.id), id, to);
    const byId = new Map(bento.sessions.map((s) => [s.id, s]));
    setBento({ ...bento, sessions: order.map((one) => byId.get(one) as Session) });
    setSaving(true);
    act(putOrder(mac, order).finally(() => setSaving(false)));
  }, hold);
  // A menu or an open widget closes the button that a swipe shows.
  const { swiped, swipe } = drag;
  useEffect(() => { if (menu || open) swipe(null); }, [menu, open, swipe]);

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

  const cancelUpdate = useUpdates(!open && !menu && !pulling && !drag.lifted ? bento : null);
  return (
    <Connection.Provider value={mac}>
      <View onTouchStart={cancelUpdate} onStartShouldSetResponder={() => swiped !== null} onResponderRelease={() => swipe(null)}
        style={{ flex: 1, backgroundColor: t.ground }}>
      {failure !== '' && (
        <Pressable testID="band" onPress={changed} style={{ backgroundColor: '#d70015', paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: 18 }}>
          <Text numberOfLines={1} style={{ color: '#ffffff', fontSize: 15 }}>
            <Text style={{ fontWeight: '700' }}>Not connected</Text>{`  ${failure}`}
          </Text>
        </Pressable>
      )}
      <Animated.ScrollView
        ref={drag.scroller} scrollEnabled={drag.lifted === null} scrollEventThrottle={16}
        onScroll={drag.onScroll} onScrollBeginDrag={() => swipe(null)}
        onContentSizeChange={(_, h) => { drag.content.value = h; }}
        onLayout={(e) => { drag.viewport.value = e.nativeEvent.layout.height; }}
        aria-hidden={expanded} importantForAccessibility={expanded ? 'no-hide-descendants' : 'auto'}
        style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, padding: 12, paddingTop: failure !== '' ? 12 : insets.top + 12, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={refresh} />}
      >
        {bento === null && failure === '' && <Juggle fill />}
        {bento?.sessions.map((session) => (
          <Widget key={session.id} session={session} onOpen={() => openSession(session)} onHome={() => home(session)} drag={drag} />
        ))}
        {mac.hosted && bento !== null && (
          <Pressable testID="company-menu" accessibilityRole="button" accessibilityLabel={`${mac.name}: people and devices`} onPress={deviceMenu}
            style={({ pressed }) => ({ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 16, opacity: pressed ? 0.65 : 1 })}>
            <Text numberOfLines={1} style={{ flexShrink: 1, color: t.soft, fontSize: 15, fontWeight: '600' }}>{mac.name}</Text>
            <View style={{ flexDirection: 'row', gap: 3 }}>
              {[0, 1, 2].map((dot) => <View key={dot} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: t.soft }} />)}
            </View>
          </Pressable>
        )}
        <Pressable testID="space" accessibilityLabel="This phone" style={{ flexGrow: 1, minHeight: 96 + insets.bottom, ...noSelect }} onPress={() => swipe(null)}
          onLongPress={() => { if (Platform.OS === 'web') held.current = true; else deviceMenu(); }}
          onPressOut={() => { if (held.current) deviceMenu(); held.current = false; }} />
      </Animated.ScrollView>
      {bento && bento.sessions.every((s) => s.pinned) && (
        <View style={{ paddingBottom: insets.bottom + 12, paddingHorizontal: 16, paddingTop: 12, gap: 12, alignItems: 'center' }}>
          <Text style={{ color: t.soft, fontSize: 15, textAlign: 'center' }}>{MAKE}</Text>
          <Pressable accessibilityRole="button" onPress={connect} style={({ pressed }) => ({ backgroundColor: t.mine,
            borderRadius: 24, paddingVertical: 14, paddingHorizontal: 20, opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ color: t.onMine, fontSize: 16, fontWeight: '600', textAlign: 'center' }}>{CONNECT}</Text>
          </Pressable>
        </View>
      )}
      {open !== null && bento !== null && (
        <Expanded key={open.id} mac={mac} bento={bento} session={open} onAdd={() => act(add(mac, open.id))} onHome={home} onClose={close} />
      )}
      <Menu menu={menu} onClose={() => setMenu(null)} />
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
      ? <View style={{ flex: 1, backgroundColor: t.ground, padding: 28, justifyContent: 'center' }}><Text style={{ color: t.soft, fontSize: 17 }}>{HOSTED ? 'This build has no server, so it reaches no company.' : 'This build has no company, so it reaches no Mac.'}</Text></View>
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
