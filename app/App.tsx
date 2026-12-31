import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionSheetIOS, ActivityIndicator, Alert, AppState, BackHandler, Dimensions, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View,
  useColorScheme, useWindowDimensions, type HostInstance, type ScrollViewInstance,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import * as Updates from 'expo-updates';
import { GestureDetector, GestureHandlerRootView, usePanGesture, type PanGestureConfig } from 'react-native-gesture-handler';
import Animated, { Easing, LinearTransition, ReduceMotion, interpolate, scrollTo, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle,
  FadeIn, ZoomIn, useDerivedValue, useFrameCallback, useReducedMotion, useScrollOffset, useSharedValue, withDelay, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { add, dueOf, hasAgent, loadBento, loadSession, moved, onHomeScreen, putOrder, remove, toTop, updated, type Bento, type Session } from './lib/data';
import { EDGE, fit, gridOf, type Box } from './lib/grid';
import { RELAY, InvalidCode, Unpaired, appAddress, inviteOf, setupOfLink, type Mac } from './lib/mac';
import { Approval } from './lib/approval';
import { Subscription, shop } from './lib/checkout';
import { Source, SOURCE } from './lib/source';
import { Brand, Button, CONNECT, Connect, Connector, Invite, Quiet, Send, Title, deadline, useInvite } from './lib/invite';
import { Address, DELETE, DELETED, DELETES, DEVICE, Device, ENDED, Ending, HOSTED, INVITE, PEOPLE, People, SIGNIN, START, SignIn, Start, deletion, dropSigned, hostedFailure, leaving, takeSigned } from './lib/hosted';
import { SAVED, forgetCode, kept, pair, savedMac, waitForMac, type Message, keepCopy, keptCopy } from './lib/store';
import { clearWidgets, idOfLink, lineOf, publish } from './lib/home-screen';
import { tellServer, type Plan } from './lib/plan';
import { scheduleWidgets } from './lib/widget-refresh';
import { MenuView, type MenuComponentRef } from '@expo/ui/community/menu';
import { homeScreen, type Choice as Placed } from './modules/coconut-widgets';
import { Control, Glass } from './lib/glass';
import { Steps, type Step } from './lib/seats';
import { onTap, onToken, register, disconnectPhone } from './lib/notify';
import { Pager, type Shown } from './lib/pager';
import { useTheme, widgetScale } from './lib/theme';
import { Connection, Face, LARGEST, Picture, Tiles, labelHigh, useLook } from './lib/tiles';
import { BOX, MARK, holes } from './lib/juggle';
import { hosted, type Setup } from './lib/tunnel';
import { build, useUpdates } from './lib/updates';

// A company with no Mac never reads the word.
const failureOf = (error: unknown, noMac = false): string => noMac ? hostedFailure(error) : (error instanceof TypeError ? 'Your Mac is not reachable.' : (error instanceof Error ? error.message : String(error)));
const IOS = Platform.OS === 'ios', WEB = Platform.OS === 'web';
// The Mac build is the iPhone app with Mac Catalyst (plugins/mac.js). Its widgets go on the desktop. expo-camera does
// not build for Mac Catalyst, so the Mac has no camera module and takes an invite as a pasted link.
const MAC = Platform.OS === 'ios' && Platform.isMacCatalyst;
const Camera = MAC ? null : require('expo-camera') as typeof import('expo-camera');
const noCamera = () => [null, async () => ({ granted: false })] as const;
const useCameraPermissions = Camera?.useCameraPermissions ?? noCamera;
const THIS = 'Coconuts on ' + (MAC ? 'Mac' : Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'the web');

function Juggle({ size = 22, fill = false, color }: { size?: number; fill?: boolean; color?: string }) {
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
  // A mark that stands still looks as if the app stopped. The indicator of the system is right with Reduce Motion.
  const juggler = still && !WEB ? <ActivityIndicator accessibilityLabel="Loading" color={color ?? t.soft} /> : (
    <View testID="juggle" accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ width: BOX.width * size, height: BOX.height * size, overflow: 'hidden' }}>
      {(still ? MARK : holes(seconds)).map((hole, index) => (
        <View key={index} style={{ position: 'absolute', left: (hole.x - 0.5) * size, top: (hole.y - 0.5) * size, width: size, height: size, borderRadius: size / 2, backgroundColor: color ?? t.ink }} />
      ))}
    </View>
  );
  return fill ? <View style={{ height: Dimensions.get('window').height * 0.7, alignItems: 'center', justifyContent: 'center' }}>{juggler}</View> : juggler;
}

const setupIn = (value: string): Setup | null => inviteOf(value)?.setup ?? setupOfLink(value);

// `first` and `back`: the page that connects an agent opens this at the other ways to sign in, with one of its own.
// `gone`: an account was deleted here a moment ago. `asks`: what the link that the person opened needs the sign-in for.
function Pair({ onMac, onStart = onMac, first, back, gone, asks }: { onMac: (mac: Mac) => void; onStart?: (mac: Mac) => void; first?: React.ReactNode; back?: () => void; gone?: boolean; asks?: { title: string; line: string } }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height: high } = useWindowDimensions();
  const [message, show] = useState<Message>();
  const [note, setNote] = useState(gone && !SIGNIN.length ? DELETED + '.' : '');
  const [link, setLink] = useState('');
  const [scanning, setScanning] = useState(false);
  const [permission, request] = useCameraPermissions();
  const taken = useRef(false);
  // Where a company can start, the Mac stays closed, with no code and no polling, until the person opens it
  // or a code from an earlier visit still waits for its Mac.
  const [withMac, openMac] = useState(!HOSTED);
  const [others, showOthers] = useState(SIGNIN.length === 0 || back !== undefined);
  useEffect(() => {
    if (HOSTED) kept('coconuts.code').then((saved) => { if (JSON.parse(saved ?? 'null')?.expires * 1000 > Date.now()) { openMac(true); if (asks !== ENDED) showOthers(true); } }).catch(() => undefined);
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
    const setup = setupIn(value);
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

  const said = note !== '' && <Text accessibilityLiveRegion="polite" style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{note}</Text>;
  const wrong = link.trim() !== '' && !setupIn(link);
  const leave = () => { setScanning(false); if (back) back(); else showOthers(!others); };
  const macCard = (
    <View style={{ gap: 16 }}>
      <Title>Pair with your Mac</Title>
      {message && <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>Paste the message into your coding agent, or open the link for Terminal.</Text>}
      {message ? <Send key={message.url} {...message} copy /> : !appAddress ?
        <Text style={{ color: t.bad }}>Check the company’s app address.</Text> :
        !note && <View style={{ alignItems: 'center' }}><Juggle size={10} /></View>}
      {message && <Text style={{ color: t.soft, fontSize: 13, lineHeight: 16 }}>
        {message.legacy && 'Older relay · 10 minutes only\n'}
        One use · Expires {deadline(message.expires)}
        {'\n'}Reopen Coconuts by then to finish pairing.
      </Text>}
      {said}
    </View>
  );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.ground }} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, padding: 16, paddingTop: insets.top + Math.max(16, Math.round(high * 0.12)), paddingBottom: insets.bottom + 24 }}>
      {/* It hangs from one line, so a step with more in it does not move the title. */}
      <View style={{ width: '100%', maxWidth: 400, alignSelf: 'center', gap: 32 }}>
        <Brand />
        {!others ? <><SignIn onOther={leave} {...gone ? { title: DELETED, line: 'You can sign in again at any time and start over. If you are in another company too, your account there stays until you delete it.' } : asks} />{said}</> : <>
          {SIGNIN.length > 0 && <Title>Other ways to sign in</Title>}
          {first}
          <Address onGo={leave} />
          {START ? <Start device={THIS} onMac={onStart} /> : !HOSTED && macCard}
          <View style={{ gap: 16 }}>
            <Title second>Have an invite?</Title>
            {scanning ? <>
              <View style={{ height: 280, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000000' }}>
                {Camera && <Camera.CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (!take(data)) setNote('This is not a Coconuts invite.'); }} />}
              </View>
              <Button text="Cancel" onPress={() => setScanning(false)} secondary />
            </> : Camera && <Button text="Scan QR Code" onPress={scan} secondary />}
            <TextInput
              value={link} onChangeText={pasted} accessibilityLabel="Pairing link" clearButtonMode="while-editing" placeholder="Or paste a pairing link" placeholderTextColor={t.soft} autoCapitalize="none" autoCorrect={false}
              style={{ backgroundColor: t.faint, color: t.ink, borderRadius: 16, padding: 16, fontSize: 17 }}
            />
            {wrong ? <Text accessibilityLiveRegion="polite" style={{ color: t.bad, fontSize: 15, lineHeight: 20 }}>This pairing link is wrong or incomplete. Copy the whole link and paste it again.</Text> : !withMac && said}
          </View>
          {HOSTED && (withMac ? macCard : (
            <View style={{ marginTop: -24 }}><Quiet testID="pair-mac" text="Pair with a Mac" onPress={() => openMac(true)} /></View>
          ))}
        </>}
        {others && (back || SIGNIN.length > 0) && <View style={{ marginTop: -24 }}><Quiet testID="sign-in-others" text="Back" onPress={leave} /></View>}
      </View>
    </ScrollView>
  );
}

const settle = LinearTransition.duration(180);
// A browser sends a click this soon after a hold or a drag. It is not a tap.
const CLICK = 100;
// A hold is felt clearly, and a new place in the list lightly.
const haptic = (hold = false) => {
  if (Platform.OS !== 'web') (hold ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium) : Haptics.selectionAsync()).catch(() => undefined);
};

// The dropdown of Android takes the touches of the screen, so there it waits until the finger lifts.
const LATE = Platform.OS === 'android';
const SLOP = 10; // A finger that rests on the glass moves this much.

type Rect = { id: string; x: number; y: number; w: number; h: number };
type Drag = ReturnType<typeof useDrag>;

// A hold opens the menu of a widget. When the finger then moves, `leave` closes it and the widget follows the finger.
function useDrag(enabled: boolean, move: (from: string, to: string) => void, hold: (s: Session, view: HostInstance) => void, leave: () => void) {
  const { height } = useWindowDimensions();
  const [lifted, setLifted] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const views = useRef(new Map<string, HostInstance>()).current;
  const rects = useSharedValue<Rect[]>([]);
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const offset = useSharedValue(0);
  const content = useSharedValue(0);
  const viewport = useSharedValue(0);
  const start = useSharedValue(0);
  const finger = useSharedValue({ x: 0, y: 0, dx: 0, dy: 0 });
  const from = useSharedValue<{ x: number; y: number } | null>(null); // Where the finger began to move the widget.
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
  const show = (session: Session) => { const view = views.get(session.id); if (view) hold(session, view); };
  const lift = (session: Session) => {
    setLifted(session.id);
    haptic(true);
    if (!LATE) show(session);
    rects.value = Array.from(views, ([key, view]) => {
      const { x, y, width: w, height: h } = view.getBoundingClientRect();
      return { id: key, x, y, w, h };
    });
  };
  const begin = () => {
    setMoving(true);
    leave();
  };
  const finish = (session: Session, to: string, moved: boolean, canceled: boolean) => {
    setLifted(null);
    setMoving(false);
    rects.value = [];
    if (canceled) return;
    if (!moved) return LATE ? show(session) : undefined;
    if (to && session.id !== to) {
      haptic();
      move(session.id, to);
    }
  };
  return { enabled, lifted, moving, views, lift, begin, finish, hold, scroller, onScroll, offset, content, viewport, start, finger, from, target };
}

function Working({ color }: { color: string }) {
  return <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <Juggle size={7} color={color} /><Text style={{ color, fontSize: 15, flexShrink: 1 }}>Working…</Text>
  </View>;
}

// Why a day has a yellow mark, for a person who does not see the color.
const soon = ({ first_view, display }: Session) => {
  const lead = (first_view ?? display)?.tiles[0];
  return lead?.tasks && dueOf(lead.rows?.[0]?.due)?.word;
};

// One widget of a list: the first view on its tile, and below it the name and when it last refreshed. A tap opens all of it.
// `drags`: its list feels the hold. A right click and the menu key of a browser open the same menu.
function Widget({ session, box, hint, acts, lifted = false, moving = false, drags = false, open = false, onOpen, onHold }: {
  session: Session; box: Box; hint?: string; acts: Choice[]; lifted?: boolean; moving?: boolean; drags?: boolean; open?: boolean; onOpen: (view: HostInstance | null) => void; onHold?: (view: HostInstance) => void;
}) {
  const t = useTheme();
  const { id, title, state } = session;
  const view = useRef<HostInstance>(null);
  const menu = onHold && (() => { if (view.current) onHold(view.current); });
  // Under the finger the card gets smaller until the hold is felt, and then it comes back. The system does this itself for its own menu.
  const size = useSharedValue(1), gives = !useReducedMotion() && (drags || !IOS);
  const press = (down: boolean) => { if (gives || !down) size.value = down ? withDelay(60, withTiming(0.95, { duration: 390 })) : withSpring(1, { duration: 300, dampingRatio: 0.75 }); };
  useEffect(() => { if (lifted) press(false); }, [lifted]);
  const card = useAnimatedStyle(() => ({ transform: [{ scale: size.value }] }));
  const answered = !!(session.line || session.display || session.picture);
  const when = state === 'working' ? (answered ? 'Refreshing…' : 'Working…') : state === 'failed' && answered ? 'Update failed' : updated(session);
  return (
    <Pressable ref={view} testID={`widget-${id}`} onPress={() => onOpen(view.current)} onPressIn={() => press(true)} onPressOut={() => press(false)}
      onLongPress={() => { if (!drags && menu) { haptic(true); press(false); menu(); } }}
      {...WEB && { 'aria-haspopup': 'menu', onContextMenu: (event: React.MouseEvent<HTMLElement, PointerEvent>) => {
        if (event.nativeEvent.pointerType === 'touch') return;
        event.preventDefault();
        menu?.();
      } }}
      accessibilityRole="button" accessibilityLabel={[...new Set([title, soon(session), lineOf(session), when])].filter(Boolean).join('. ')} accessibilityHint={hint}
      accessibilityActions={acts.map(({ text }) => ({ name: text, label: text }))} onAccessibilityAction={({ nativeEvent: { actionName } }) => acts.find(({ text }) => text === actionName)?.onPress?.()}
      style={({ pressed }) => ({ width: box.width, opacity: pressed && !lifted && !gives ? 0.7 : 1, ...noSelect })}>
      <Animated.View style={[{ borderRadius: 24, opacity: open ? 0 : 1, boxShadow: moving ? '0 8px 24px rgba(0,0,0,0.25)' : 'none' }, card]}>
        <Face session={session} width={box.width} height={box.height} working={<Juggle size={12} />} />
      </Animated.View>
      <View style={{ height: labelHigh(), paddingTop: 8, paddingHorizontal: 16 }}>
        <Text maxFontSizeMultiplier={LARGEST} numberOfLines={1} style={{ color: t.ink, fontSize: 13, lineHeight: 16, fontWeight: '600' }}>{title}</Text>
        <Text testID="updated" maxFontSizeMultiplier={LARGEST} numberOfLines={1} style={{ color: t.soft, fontSize: 11, lineHeight: 12 }}>{when}</Text>
      </View>
    </Pressable>
  );
}

// On the member's own list a hold lifts a widget, and it goes to the place where the finger leaves it.
function Movable({ session, box, acts, open, onOpen, drag }: { session: Session; box: Box; acts: Choice[]; open: boolean; onOpen: () => void; drag: Drag }) {
  const lifted = drag.lifted === session.id;
  const { id } = session;
  const { enabled, moving, lift, begin, finish, offset, start, finger, from, target } = drag;
  const held = useRef(false);
  const hold = () => {
    held.current = true;
    lift(session);
  };
  const end = (to: string, moved: boolean, canceled: boolean) => {
    setTimeout(() => { held.current = false; }, CLICK);
    finish(session, to, moved, canceled);
  };
  const reduced = useReducedMotion();
  // The detector sets these on mount. Gesture Handler reads the config again after a render.
  const web = { touchAction: 'manipulation', userSelect: 'none' } as const;
  const config: PanGestureConfig & typeof web = {
    touchAction: web.touchAction, userSelect: web.userSelect, enabled, activateAfterLongPress: 450,
    onActivate: (e) => {
      'worklet';
      start.value = offset.value;
      from.value = null;
      finger.value = { x: e.absoluteX, y: e.absoluteY, dx: 0, dy: 0 };
      scheduleOnRN(hold);
    },
    onUpdate: (e) => {
      'worklet';
      if (!from.value) {
        if (Math.hypot(e.translationX, e.translationY) < SLOP) return;
        from.value = { x: e.translationX, y: e.translationY };
        scheduleOnRN(begin);
      }
      finger.value = { x: e.absoluteX, y: e.absoluteY, dx: e.translationX - from.value.x, dy: e.translationY - from.value.y };
    },
    onDeactivate: (e) => {
      'worklet';
      scheduleOnRN(end, target.value, from.value !== null, e.canceled);
    },
  };
  const pan = usePanGesture(config);
  const movement = useAnimatedStyle(() => ({
    opacity: target.value === id && !lifted ? 0.55 : 1,
    transform: [
      { translateX: lifted ? finger.value.dx : 0 },
      { translateY: lifted ? finger.value.dy + offset.value - start.value : 0 },
      { scale: withTiming(lifted && moving && !reduced ? 1.035 : 1, { duration: 130 }) },
    ],
  }));
  return (
    <Animated.View layout={settle} style={[{ position: 'absolute', left: box.left, top: box.top, zIndex: lifted ? 10 : 0 }, movement]}
      ref={(view: HostInstance | null) => { if (view) drag.views.set(id, view); else drag.views.delete(id); }}>
      <GestureDetector gesture={pan} {...web}>
        <View>
          <Widget session={session} box={box} hint="Touch and hold to arrange." acts={acts} lifted={lifted} moving={lifted && moving} open={open}
            onOpen={() => { if (!held.current) onOpen(); held.current = false; }} drags={enabled} onHold={(view) => drag.hold(session, view)} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

// What scrolls below the top edge of the screen fades there, and the title of the page stays as a small one. `past`: where
// the large title has left. Without it the title always stands there.
function Edge({ offset, title, top, past }: { offset?: SharedValue<number>; title: string; top: number; past?: number }) {
  const t = useTheme();
  const style = useAnimatedStyle(() => ({ opacity: !offset || !past ? 1 : interpolate(offset.value, [past - 16, past], [0, 1], 'clamp') }));
  return (
    <Animated.View testID="edge" pointerEvents="none" aria-hidden={!!offset} style={[{ position: 'absolute', zIndex: 1, top: 0, left: 0, right: 0, paddingTop: top, paddingBottom: 12,
      backgroundImage: `linear-gradient(${t.ground} ${top + 28}px, ${t.ground}00)` }, style]}>
      <View style={{ height: 44, justifyContent: 'center' }}>
        <Text accessibilityRole={offset ? undefined : 'header'} maxFontSizeMultiplier={1.2} numberOfLines={2} style={{ marginHorizontal: EDGE + 56, color: t.ink, fontSize: 17, lineHeight: 20, fontWeight: '600', textAlign: 'center' }}>{title}</Text>
      </View>
    </Animated.View>
  );
}

// One page of the pager: whose list it is, its widgets in a grid, and what comes below them.
function List({ page, top, offset, foot = page.foot, more, sessions, tile, pulling, onRefresh, children, ...scroll }: {
  page: Shown; top: number; offset: SharedValue<number>; foot?: number; more?: React.ReactNode; sessions: Session[]; tile: (session: Session, box: Box) => React.ReactNode;
  pulling: boolean; onRefresh: () => void; children?: React.ReactNode;
} & Pick<React.ComponentProps<typeof Animated.ScrollView>, 'ref' | 'scrollEnabled' | 'onScroll' | 'onContentSizeChange' | 'onLayout'>) {
  const t = useTheme();
  const { boxes, width, height } = gridOf(page.width, sessions.map((session) => session.size ?? 'medium'), labelHigh());
  const grown = Math.min(1.6, useWindowDimensions().fontScale); // The name grows this much at most with the text size of the phone.
  const name = page.at === 0 ? 'My Widgets' : page.person.name;
  const size = fit(name, width / grown, [34, 28]);
  return (
    <View style={{ flex: 1 }}>
    <Edge offset={offset} title={name} top={top} past={size} />
    {more && <View style={{ position: 'absolute', zIndex: 2, top, right: (page.width - width) / 2 }}>{more}</View>}
    <Animated.ScrollView {...scroll} scrollsToTop={page.top} scrollEventThrottle={16} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: foot, alignItems: 'center' }}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} />}>
      {/* A smaller name takes the height of a full one, so the grid does not jump during a swipe. */}
      <View style={{ width, minHeight: Math.max(44, 40 * grown) + 16, justifyContent: 'flex-end', paddingBottom: 16 }}>
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} numberOfLines={3} style={{ marginRight: more ? 56 : 0, color: t.ink, fontSize: size, lineHeight: size === 34 ? 40 : 32, letterSpacing: -size * 0.025, fontWeight: '700' }}>{name}</Text>
        {page.person.signed_in === false && <Text maxFontSizeMultiplier={1.6} style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{`${name} is not signed in on a device.`}</Text>}
      </View>
      <View style={{ width, height }}>{sessions.map((session, i) => tile(session, boxes[i]))}</View>
      {children}
    </Animated.ScrollView>
    </View>
  );
}

// The list of another member, read when its page comes near and again after a change. Only its owner can arrange it.
function Theirs({ mac, page, top, change, tile, disconnect }: {
  mac: Mac; page: Shown; top: number; change: number; tile: (session: Session, box: Box) => React.ReactNode; disconnect: () => void;
}) {
  const t = useTheme();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [failure, setFailure] = useState('');
  const [pulling, setPulling] = useState(false);
  const read = useRef(-1), turn = useRef(0);
  const view = useAnimatedRef<Animated.ScrollView>(), offset = useScrollOffset(view);
  const load = () => {
    const current = ++turn.current;
    read.current = change;
    loadBento(mac, page.person.id).then((found) => {
      if (current !== turn.current) return;
      setSessions(found.sessions);
      setFailure('');
    }).catch((error) => {
      if (current !== turn.current) return;
      if (error instanceof Unpaired) disconnect();
      else setFailure(failureOf(error, mac.hosted));
    }).finally(() => { if (current === turn.current) setPulling(false); });
  };
  useEffect(() => { if (page.active ? read.current !== change : page.near && read.current < 0) load(); });
  // A list that comes back starts at its top, so the small title must not stay.
  useEffect(() => { if (!page.near) offset.value = 0; }, [page.near, offset]);
  if (!page.near) return null;
  return (
    <List ref={view} offset={offset} page={page} top={top} sessions={sessions ?? []} tile={tile} pulling={pulling} onRefresh={() => { setPulling(true); load(); }}>
      {sessions === null && (failure === '' ? <Juggle fill />
        : <Pressable accessibilityRole="button" onPress={load} style={{ padding: 28 }}><Text style={{ color: t.soft, fontSize: 15, textAlign: 'center' }}>{`${failure} Tap to try again.`}</Text></Pressable>)}
    </List>
  );
}

// All that a widget shows, at full size.
function Display({ session }: { session: Session }) {
  const c = useLook(session);
  const { display, picture, line, state, reason } = session;
  return (
    <>
      {display && <Tiles session={session} />}
      {picture && <Picture session={session} />}
      {!!line && <Text selectable style={{ color: c.ink, fontSize: 17, lineHeight: 24 }}>{line}</Text>}
      {state === 'failed' && <Text style={{ color: c.bad, fontSize: 15 }}>{reason || 'The last update failed.'}</Text>}
    </>
  );
}

// A choice with nothing to press only says something. With `at` a menu opens there, else a sheet comes from the bottom.
interface Choice { text: string; testID?: string; bad?: boolean; onPress?: () => void }
interface Place { x: number; y: number; width: number; height: number; card?: boolean }
interface MenuOf { title: string; at?: Place; note?: string; strong?: boolean; choices: Choice[]; body?: React.ReactNode }
const MAKE = 'Make widgets in Claude or ChatGPT';
const TRY = 'Try in Claude or ChatGPT:\n“Make a widget of our open pull requests.”';
const noSelect = Platform.OS === 'web' ? { userSelect: 'none', WebkitTouchCallout: 'none' } as const : {};

const PLACE = MAC ? 'Desktop' : 'Home Screen';
const HOME = `Add to ${PLACE}`;
const ADD = 'Add to My Widgets';

function HomeSteps({ title, request }: { title: string; request?: Promise<boolean> }) {
  const t = useTheme();
  const [offered, setOffered] = useState(false);
  useEffect(() => { request?.then(setOffered); }, [request]);
  const web = Platform.OS === 'web';
  const ios = Platform.OS === 'ios' || web && /iPhone|iPad|iPod/.test(navigator.userAgent);
  const android = Platform.OS === 'android' || web && /Android/.test(navigator.userAgent);
  const line = { color: t.ink, fontSize: 17, lineHeight: 24 };
  const steps = (name: string, lines: string[]) => (
    <View style={{ gap: 12 }}>
      <Text style={{ ...line, fontWeight: '700' }}>{name}</Text>
      {lines.map((words, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 12 }}>
          <Text style={{ ...line, width: 20, color: t.soft }}>{i + 1}</Text>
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
        `On the card that opens, set Shows to “${title}”. If no card opens, hold the widget and tap Edit Widget.`,
      ])}
      {!ios && !MAC && steps('Android', offered ? [
        `Confirm the launcher’s request to add “${title}”.`,
        'Hold the widget to resize it or change what it shows.',
      ] : [
        'Hold an empty spot on your Home Screen and tap Widgets.',
        `Find Coconuts, drag it into place and choose “${title}”.`,
      ])}
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>Choose “First on my list” to follow the order you set in Coconuts.</Text>
    </View>
  );
}

// The menu of the system, for a thing that it draws around (iPhone) or below (Android).
const system = (choices: Choice[], pick = (choice: Choice) => choice.onPress?.()) => ({
  actions: choices.map(({ text, bad, onPress }) => ({ id: text, title: text, attributes: { destructive: bad, disabled: !onPress } })),
  onPressAction: ({ nativeEvent }: { nativeEvent: { event: string } }) => { const choice = choices.find(({ text }) => text === nativeEvent.event); if (choice) pick(choice); },
});

function Dropdown({ menu: { choices }, at, onClose }: { menu: MenuOf; at: Place; onClose: () => void }) {
  const view = useRef<MenuComponentRef>(null);
  const picked = useRef<Choice>(null);
  useEffect(() => { view.current?.show(); }, []);
  return (
    <MenuView ref={view} style={{ position: 'absolute', left: at.x, top: at.y }} {...system(choices, (choice) => { picked.current = choice; })}
      onCloseMenu={() => { onClose(); picked.current?.onPress?.(); }}>
      <View style={{ width: at.width, height: at.height }} />
    </MenuView>
  );
}

// The menu that the app draws: in a browser, and on an iPhone for a widget that a hold can also move. It copies the
// menu of iOS: the card stays bright, the rest goes darker, and the menu opens below it when there is room.
const WIDE = 250, ROW = 42;
const cardOf = (view: HostInstance): Place => {
  const { x, y, width, height } = view.getBoundingClientRect();
  return { x, y, width, height: height - labelHigh(), card: true };
};
function Drawn({ menu: { title, choices }, at, onClose }: { menu: MenuOf; at: Place; onClose: () => void }) {
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const [tall, setTall] = useState(choices.length * ROW + 20);
  const pressed = useRef(false); // A browser also sends a click for the touch that opened the menu.
  const gap = at.card ? 16 : 8, end = screen.height - insets.bottom - 8;
  const below = at.y + at.height + gap, above = at.y - gap - tall, fits = below + tall <= end;
  const middle = at.x + at.width / 2;
  const left = at.width > WIDE ? middle - WIDE / 2 : middle <= screen.width / 2 ? at.x : at.x + at.width - WIDE;
  const keys = (event: React.KeyboardEvent<HTMLElement>) => {
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not([aria-disabled=true])'));
    const now = rows.indexOf(document.activeElement as HTMLElement);
    const to = ({ ArrowDown: now + 1, ArrowUp: now < 0 ? -1 : now - 1, Home: 0, End: -1 } as Record<string, number>)[event.key];
    if (to === undefined) return;
    event.preventDefault();
    rows[(to + rows.length) % rows.length]?.focus();
  };
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={{ position: 'absolute', zIndex: 20, top: 0, right: 0, bottom: 0, left: 0 }}>
      {/* First, so the keyboard begins in it. A browser hides it before an animation, and then it takes no focus. */}
      <Animated.View entering={WEB ? undefined : ZoomIn.duration(180)} role={WEB ? 'menu' : undefined} aria-label={WEB ? title : undefined}
        onLayout={(e) => setTall(e.nativeEvent.layout.height)} {...WEB && { onKeyDown: keys } as object}
        style={{ position: 'absolute', zIndex: 1, width: WIDE, left: Math.max(EDGE, Math.min(left, screen.width - EDGE - WIDE)),
          top: fits ? below : above >= insets.top ? above : Math.max(insets.top, end - tall), transformOrigin: fits ? 'top' : 'bottom' }}>
        <Glass style={{ alignItems: 'stretch', padding: 10, borderRadius: 31 }}>
          {choices.map(({ text, testID, bad, onPress }) => (
            <Pressable key={text} role={WEB ? 'menuitem' : 'button'} disabled={!onPress} testID={testID ?? `menu-${text}`} onPress={() => { onClose(); onPress?.(); }}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({ minHeight: ROW, justifyContent: 'center', paddingLeft: 16, paddingRight: 8, paddingVertical: 8, borderRadius: 21, backgroundColor: onPress && (pressed || hovered) ? 'rgba(128,128,128,0.2)' : undefined })}>
              <Text style={{ color: bad ? t.bad : onPress ? t.ink : t.soft, fontSize: onPress ? 17 : 13 }}>{text}</Text>
            </Pressable>
          ))}
        </Glass>
      </Animated.View>
      <Pressable testID="menu-close" accessibilityRole="button" accessibilityLabel="Close" onPressIn={() => { pressed.current = true; }}
        onPress={() => { if (pressed.current || !WEB) onClose(); }} style={{ flex: 1, overflow: 'hidden' }}>
        {at.card && <Animated.View entering={FadeIn.duration(150)} style={{ position: 'absolute', left: at.x, top: at.y, width: at.width, height: at.height, borderRadius: 24,
          boxShadow: `0 6px 32px rgba(0,0,0,0.25), 0 0 0 3000px rgba(0,0,0,${dark ? 0.5 : 0.2})` }} />}
      </Pressable>
    </View>
  );
}

// "…", for the company, and for an open widget of the member's own list. The iPhone opens its menu from the button itself. `MenuView` cannot name a button.
const UI = IOS ? { ...require('@expo/ui/swift-ui') as typeof import('@expo/ui/swift-ui'), ...require('@expo/ui/swift-ui/modifiers') as typeof import('@expo/ui/swift-ui/modifiers') } : null;
const ROUND = { width: 44, height: 44, borderRadius: 22, flexDirection: 'row', gap: 4 } as const;
// Two sides of a turned square.
function Chevron({ off }: { off?: boolean }) {
  return <View style={{ width: 12, height: 12, marginLeft: 5, borderColor: useTheme().ink, borderLeftWidth: 2.5, borderBottomWidth: 2.5, opacity: off ? 0.3 : 1, transform: [{ rotate: '45deg' }] }} />;
}
function More({ choices, testID, onOpen }: { choices: Choice[]; testID: string; onOpen: (at: Place) => void }) {
  const t = useTheme();
  const view = useRef<HostInstance>(null);
  const dots = [0, 1, 2].map((dot) => <View key={dot} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: t.ink }} />);
  // What only says something is the title of the last group, which has the choice that ends something.
  const row = ({ text, bad, onPress }: Choice) => UI && <UI.Button key={text} label={text} role={bad ? 'destructive' : undefined} onPress={onPress} />;
  if (UI) return (
    <UI.Host testID={testID} style={{ width: 44, height: 44 }} ignoreSafeArea="all">
      <UI.Menu label={<UI.RNHostView matchContents><Glass style={ROUND}>{dots}</Glass></UI.RNHostView>} modifiers={[UI.accessibilityLabel('More')]}>
        {choices.filter(({ bad, onPress }) => onPress && !bad).map(row)}
        <UI.Section title={choices.find(({ onPress }) => !onPress)?.text}>{choices.filter(({ bad }) => bad).map(row)}</UI.Section>
      </UI.Menu>
    </UI.Host>
  );
  return <Control ref={view} testID={testID} accessibilityLabel="More" aria-haspopup="menu" style={ROUND}
    onPress={() => { if (view.current) onOpen(view.current.getBoundingClientRect()); }}>{dots}</Control>;
}

function Menu({ menu, onClose }: { menu: MenuOf | null; onClose: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [step, setStep] = useState<Step>(); // A step inside the body, as the seats inside People.
  const page = useRef<ScrollViewInstance>(null);
  useEffect(() => page.current?.scrollTo({ y: 0, animated: false }), [step?.title]); // Each step starts at its top.
  // On an iPhone, a question before a loss is the action sheet of the system, and a thing to know is its alert.
  useEffect(() => {
    if (!IOS || !menu || menu.at || menu.body) return;
    const { title, note, choices } = menu, bad = choices.findIndex((choice) => choice.bad);
    const pick = (choice?: Choice) => { onClose(); choice?.onPress?.(); };
    if (bad < 0) Alert.alert(title, note, (choices.length ? choices : [{ text: 'OK' }] as Choice[]).map((choice) => ({ text: choice.text, onPress: () => pick(choice) })));
    else ActionSheetIOS.showActionSheetWithOptions({ title, message: note, options: choices.map(({ text }) => text), destructiveButtonIndex: bad, cancelButtonIndex: choices.length - 1 }, (i) => pick(choices[i]));
  }, [menu]);
  const sheet = useRef(menu); // It keeps its words while it goes down.
  if (menu?.body) sheet.current = menu;
  // On the web, a closed sheet gives the focus back to its button, and the browser scrolls to that button. This does it at
  // once. After a fade the list may have moved, and it would lose its place.
  if (WEB && menu === null) return null;
  if (Platform.OS === 'android' && menu?.at) return <Dropdown menu={menu} at={menu.at} onClose={onClose} />;
  // In the same window on an iPhone, because the finger that opened it still moves the widget.
  const drawn = menu?.at && <Drawn menu={menu} at={menu.at} onClose={onClose} />;
  if (IOS) return <>
    {drawn}
    <Modal visible={!!menu?.body} presentationStyle="pageSheet" animationType="slide" allowSwipeDismissal onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: t.card }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: EDGE }}>
          <Control testID={step ? 'sheet-back' : 'sheet-close'} accessibilityLabel={step ? 'Back' : 'Close'} disabled={step && !step.back} onPress={step ? step.back : onClose} style={ROUND}>
            {step ? <Chevron off={!step.back} /> : ['45deg', '-45deg'].map((rotate) => <View key={rotate} style={{ position: 'absolute', width: 18, height: 2.5, borderRadius: 2, backgroundColor: t.ink, transform: [{ rotate }] }} />)}
          </Control>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} numberOfLines={2} style={{ flex: 1, color: t.ink, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{step?.title ?? sheet.current?.title}</Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView ref={page} contentContainerStyle={{ width: '100%', maxWidth: 520, alignSelf: 'center', padding: EDGE, paddingBottom: insets.bottom + EDGE }}><Steps value={setStep}>{sheet.current?.body}</Steps></ScrollView>
      </View>
    </Modal>
  </>;
  return (
    <Modal visible={menu !== null} transparent animationType={menu?.at ? 'none' : 'fade'} onRequestClose={() => step ? step.back?.() : onClose()}>
      {drawn ||
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' }}>
        <Pressable testID="menu-close" accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ flex: 1 }} />
        {menu !== null && (
          <View style={{ backgroundColor: t.ground, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: EDGE, paddingBottom: insets.bottom + EDGE, gap: 8,
            width: '100%', maxWidth: 488, maxHeight: height - insets.top, alignSelf: 'center' }}>
            <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 4 }}>
              <Text numberOfLines={2} style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600', textAlign: 'center' }}>{step?.title ?? menu.title}</Text>
              {menu.note !== undefined && menu.note !== '' && <Text testID="menu-note" style={menu.strong ? { color: t.ink, fontSize: 15, lineHeight: 20, textAlign: 'center', paddingTop: 4 } : { color: t.soft, fontSize: 13, textAlign: 'center' }}>{menu.note}</Text>}
            </View>
            {menu.body && <ScrollView ref={page} style={{ maxHeight: Math.max(120, height - insets.top - insets.bottom - 144), backgroundColor: t.card, borderRadius: 16 }} contentContainerStyle={{ padding: 16 }}><Steps value={setStep}>{menu.body}</Steps></ScrollView>}
            {menu.body && <Pressable accessibilityRole="button" disabled={step && !step.back} onPress={step ? step.back : onClose} style={{ alignItems: 'center', padding: 12, opacity: step && !step.back ? 0.65 : 1 }}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>{step ? 'Back' : 'Done'}</Text>
            </Pressable>}
            {menu.choices.length > 0 && <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>{menu.choices.map((choice, index) => (
              <Pressable key={index} accessibilityRole="button" testID={choice.testID ?? `menu-${choice.text}`} onPress={() => { onClose(); choice.onPress?.(); }} style={({ pressed }) => ({ backgroundColor: t.card, borderRadius: 26, minHeight: 52, padding: 12, justifyContent: 'center', alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
                <Text style={{ color: choice.bad ? t.bad : t.ink, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{choice.text}</Text>
              </Pressable>
            ))}</ScrollView>}
          </View>
        )}
      </View>}
    </Modal>
  );
}

// `now`: a link opened it, so it is the first thing on the screen and does not grow. `theirs`: the person opened it in the list of
// another member.
type Opened = Session & { now?: boolean; theirs?: boolean };
const GROW = { duration: 380, easing: Easing.bezier(0.2, 0, 0, 1) }, SHRINK = { duration: 300, easing: GROW.easing };
const FADE = { duration: 200, reduceMotion: ReduceMotion.Never }; // With Reduce Motion it fades and nothing moves.

// `onHome` is absent when the widget is on the Home Screen already.
function Expanded({ mac, bento, session: opened, acts, placeOf, onMore, onAdd, onHome, onGone, onClose }: {
  mac: Mac; bento: Bento; session: Opened; acts: Choice[]; placeOf: () => Place | null; onMore: (at: Place, acts: Choice[]) => void; onAdd: () => void; onHome?: (session: Session) => void; onGone: (error: unknown) => void; onClose: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const still = useReducedMotion();
  const [detail, setDetail] = useState<Session>(opened);
  const listed = bento.sessions.find((s) => s.id === opened.id);
  const session = listed ?? detail;
  const c = useLook(session);
  const { id, title, state, by, author } = session;
  const at = session.shown_at === undefined ? session.as_of : session.shown_at;
  const asked = [...new Set([session.question, ...(detail.history ?? []).map((item) => item.question)].filter(Boolean))];
  const time = at && new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const press = listed || session.pinned ? onHome && (() => onHome(session)) : onAdd;

  useEffect(() => {
    let current = true; // Also for a widget of the company itself: the server counts that a person opened one.
    loadSession(mac, id).then((found) => { if (current) setDetail(found); }).catch((error) => { if (current) onGone(error); });
    return () => { current = false; };
  }, [mac, id, by?.member, listed?.state, listed?.as_of, listed ? null : bento, onGone]);

  // The card grows from its tile in the list and goes back there: the back control, the Android back button and the edge
  // swipe. With no tile on the screen it fades. `grown` goes from 0, the tile, to 1, the whole screen.
  const [tile, setTile] = useState(() => still || opened.now ? null : placeOf());
  const [moving, setMoving] = useState(!opened.now);
  const grown = useSharedValue(moving ? 0 : 1), full = useSharedValue(0);
  const view = useAnimatedRef<Animated.ScrollView>(), offset = useScrollOffset(view);
  const open = useCallback(() => {
    grown.value = withTiming(1, still ? FADE : GROW, (done) => {
      'worklet';
      if (done) scheduleOnRN(setMoving, false);
    });
  }, [grown, still]);
  useEffect(open, [open]);
  const aim = useCallback(() => { setTile(still ? null : placeOf()); setMoving(true); }, [still, placeOf]);
  const back = useCallback(() => {
    aim();
    grown.value = withTiming(0, still ? FADE : SHRINK, (done) => {
      'worklet';
      if (done) scheduleOnRN(onClose);
    });
  }, [still, aim, grown, onClose]);
  useEffect(() => {
    const heard = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => heard.remove();
  }, [back]);
  const swipe = usePanGesture({
    hitSlop: { left: 0, width: 28 }, activeOffsetX: 12, failOffsetY: [-20, 20],
    onActivate: () => {
      'worklet';
      if (!still) scheduleOnRN(aim);
    },
    onUpdate: (e) => {
      'worklet';
      if (!still) grown.value = 1 - 0.5 * Math.max(0, e.translationX) / width;
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && (e.translationX > width / 3 || e.velocityX > 600)) scheduleOnRN(back);
      else if (!still) scheduleOnRN(open);
    },
  });
  // After a change of the list, the person sees the list.
  const menu = acts.map((choice) => choice.text === HOME ? choice : { ...choice, onPress: () => { back(); choice.onPress?.(); } });
  const wide = Math.min(width, 720) - 2 * EDGE, side = (width - wide) / 2, head = insets.top + 68;
  // Its height is cut, not its layout, so the words do not wrap again on the way.
  const card = useAnimatedStyle(() => {
    const left = 1 - grown.value;
    if (left <= 0 || !tile) return { opacity: tile ? 1 : grown.value, minHeight: 0, maxHeight: 1e5, borderRadius: 24, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: still ? 1 : 1 - 0.06 * left }] };
    const top = head - offset.value, small = tile.width / wide, scale = 1 + (small - 1) * left, whole = Math.min(full.value || height, height - top);
    const start = tile.height / small, cut = whole + (start - whole) * left;
    return { opacity: 1, minHeight: full.value ? cut : start * left, maxHeight: cut, borderRadius: 24 / scale,
      transform: [{ translateX: (tile.x - side) * left }, { translateY: (tile.y - top) * left }, { scale }] };
  });
  const room = useAnimatedStyle(() => ({ minHeight: full.value })); // The scroll view keeps its place while the card is cut.
  const ground = useAnimatedStyle(() => ({ opacity: interpolate(grown.value, [0, 0.8], [0, 1], 'clamp') }));
  const face = useAnimatedStyle(() => ({ opacity: interpolate(grown.value, [0, 0.28], [1, 0], 'clamp') }));
  const body = useAnimatedStyle(() => ({ opacity: tile ? interpolate(grown.value, [0.22, 0.55], [0, 1], 'clamp') : 1 }));
  // Glass does not fade, so the controls come in from the edges.
  const above = useAnimatedStyle(() => ({ transform: [{ translateY: still ? 0 : (grown.value - 1) * (head + 8) }] }));
  const below = useAnimatedStyle(() => ({ transform: [{ translateY: still ? 0 : (1 - grown.value) * (insets.bottom + 80) }] }));
  const column = { width: '100%', maxWidth: 720, alignSelf: 'center' } as const;
  // On the two edges of the rows above. A long text goes below its name.
  const fact = (name: string, says: string, long?: boolean) => (
    <View style={long ? { gap: 4 } : { flexDirection: 'row', gap: 16 }}>
      {!!name && <Text style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{name}</Text>}
      <Text selectable style={{ color: t.ink, fontSize: 15, lineHeight: 20, ...(!long && { flex: 1, textAlign: 'right' }) }}>{says}</Text>
    </View>
  );

  const screen = (
    <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
      <Animated.View style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.ground }, ground]} />
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', zIndex: 1, top: 0, left: 0, right: 0 }, above]}><Edge title={title} top={insets.top + 12} /></Animated.View>
      <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', zIndex: 2, top: 0, left: 0, right: 0, paddingTop: insets.top + 12 }, above]}>
        <View pointerEvents="box-none" style={{ ...column, paddingHorizontal: EDGE, alignItems: 'flex-start' }}>
          <Control testID="session-close" accessibilityLabel="Back" onPress={back} style={ROUND}>
            <Chevron />
          </Control>
        </View>
      </Animated.View>
      {/* It stands still, on the "…" of the list. One that comes in from outside the screen stays hidden to VoiceOver. */}
      {listed && menu.length > 0 && <View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 2, top: insets.top + 12, left: side, right: side, alignItems: 'flex-end' }}>
        <More testID="widget-menu" choices={menu} onOpen={(at) => onMore(at, menu)} />
      </View>}
      <Animated.ScrollView ref={view} style={{ flex: 1 }} contentContainerStyle={{ ...column, paddingTop: head, paddingHorizontal: EDGE, paddingBottom: insets.bottom + (press ? 76 : 12) }}>
        <Animated.View style={room}>
        <Animated.View style={[{ backgroundColor: c.ground, transitionProperty: 'backgroundColor', transitionDuration: 250, overflow: 'hidden', transformOrigin: 'top left' }, card]}>
        <Animated.View testID="full-widget" onLayout={(e) => { full.value = e.nativeEvent.layout.height; }} style={[{ padding: 16, gap: 24 }, body]}>
          <Display session={session} />
          {state === 'working' && <Working color={c.soft} />}
          {session.pinned && [['Vision', bento.vision], ['Values', bento.values]].map(([label, words]) => words ? (
            <View key={label} style={{ gap: 4 }}>
              <Text accessibilityRole="header" style={{ color: c.strong, fontSize: 15, lineHeight: 20, fontWeight: '600' }}>{label}</Text>
              <Text selectable style={{ color: c.ink, fontSize: 17, lineHeight: 24 }}>{words}</Text>
            </View>
          ) : null)}
        </Animated.View>
        {moving && tile && <Animated.View pointerEvents="none" aria-hidden style={[{ position: 'absolute', left: 0, top: 0, transformOrigin: 'top left', transform: [{ scale: wide / tile.width }] }, face]}>
          <Face session={{ ...session, size: opened.size }} width={tile.width} height={tile.height} working={<Juggle size={12} color={c.ink} />} />
        </Animated.View>}
        </Animated.View>
        </Animated.View>
        <Animated.View style={[{ paddingHorizontal: 16, paddingTop: 24, gap: 16 }, body]}>
          {fact('Updated', time || 'Not yet')}
          {session.still && <Text testID="still" style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>Nothing updates this widget yet. Ask {author?.name ?? 'Claude Code or Codex'} to keep it current.</Text>}
          {author && fact('Made by', author.name)}
          {fact(by ? 'Asked by' : 'Company', (by ? by.name : bento.company) ?? '')}
          {asked.length > 0 && <View testID="questions" style={{ gap: 12 }}>{asked.map((words, index) => <React.Fragment key={index}>{fact(index ? '' : 'Request', words ?? '', true)}</React.Fragment>)}</View>}
        </Animated.View>
      </Animated.ScrollView>
      {press && <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 12 }, below]}>
        <View style={{ ...column, paddingHorizontal: EDGE }}>
          <Control tint={t.mine} onPress={press} style={{ minHeight: 52, borderRadius: 26, paddingHorizontal: 20 }}>
            <Text maxFontSizeMultiplier={1.6} style={{ color: t.onMine, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{press === onAdd ? ADD : HOME}</Text>
          </Control>
        </View>
      </Animated.View>}
    </View>
  );
  return Platform.OS === 'ios' ? <GestureDetector gesture={swipe}>{screen}</GestureDetector> : screen;
}

// The widget that a tap on the Home Screen opened the app for, and what the phone keeps of the widgets there.
interface Launch { id: string | null; saved: Bento | null }

function Home({ mac, launch: { id: asked, saved }, fresh = false, deletes = false, onDeletes, onUnpaired }: { mac: Mac; launch: Launch; fresh?: boolean; deletes?: boolean; onDeletes?: () => void; onUnpaired: (gone: boolean) => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [bento, setBento] = useState<Bento | null>(null);
  const [failure, setFailure] = useState('');
  const latest = useRef(saved); // The last list that this phone knows.
  const known = (id: string): Opened | null => { const found = latest.current?.sessions.find((s) => s.id === id); return found ? { ...found, now: true } : null; };
  const [open, setOpen] = useState<Opened | null>(() => asked ? known(asked) : null);
  const [change, setChange] = useState(0);
  const [pulling, setPulling] = useState(false);
  const [menu, setMenu] = useState<MenuOf | null>(null);
  const [invited, setInvited] = useState(0); // The height of the block that says how to make widgets.
  const [shown, show] = useState<string | null>(null); // The member whose list is in view. Null is this one.

  const opener = useRef<HostInstance | null>(null); // The widget in the list of another member that the person opened.
  const openSession = useCallback((session: Session, view: HostInstance | null = null) => {
    opener.current = view;
    setMenu(null);
    setOpen(view ? { ...session, theirs: true } : session);
  }, []);
  const close = useCallback(() => { opener.current = null; setOpen(null); }, []);
  const gone = useCallback((error: unknown) => {
    if ((error as { status?: number }).status !== 404) return;
    close();
    setMenu({ title: 'This widget no longer exists.', choices: [] });
  }, [close]);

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

  // The id of a widget that a notification or a Home Screen widget asked for and that this phone does not know. The next read opens it.
  const pending = useRef(open ? null : asked);
  const changed = useCallback(() => setChange((n) => n + 1), []);
  // "Updated 5m ago" stays true while the app is open.
  useEffect(() => {
    const minute = setInterval(changed, 60_000);
    return () => clearInterval(minute);
  }, [changed]);

  const request = useRef(0);
  const needsRead = useRef(true);
  const deleting = useRef<Promise<{ deleted: boolean }>>(undefined);
  const disconnect = useCallback(async () => {
    if (request.current < 0) return;
    request.current = -1;
    const gone = await deleting.current?.catch(() => undefined); // Another request can hear of it first.
    try {
      await disconnectPhone(mac, !!gone);
    } catch (error) {
      request.current = 0;
      setFailure(failureOf(error, mac.hosted));
      return;
    }
    onUnpaired(!!gone?.deleted);
  }, [mac, onUnpaired]);

  const read = useCallback(async () => {
    if (request.current < 0) return;
    const current = ++request.current;
    try {
      const found = await loadBento(mac);
      if (current !== request.current) return;
      latest.current = found;
      setBento(found);
      const id = pending.current;
      pending.current = null;
      if (id) {
        const target = found.sessions.find((s) => s.id === id);
        if (target) openSession(target);
        else loadSession(mac, id).then((found) => openSession(found)).catch(gone);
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
  }, [mac, disconnect, openSession, gone]);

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
        if (shop) tellServer(mac, shop).catch(() => undefined);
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
    if (shop) tellServer(mac, shop).catch(() => undefined); // A purchase that was not told to the server.
    const token = onToken(mac);
    // A notification and a Home Screen widget both open their widget: at once when this phone knows it, else after a read.
    const take = (id: string | null | undefined | false) => {
      if (!id) return;
      const found = known(id);
      pending.current = found ? null : id;
      if (found) openSession(found);
      changed();
    };
    const tap = onTap(take);
    const heard = Linking.addEventListener('url', ({ url }) => take(idOfLink(url)));
    return () => {
      heard.remove();
      token();
      tap();
    };
  }, [mac, changed, openSession]);

  const connect = () => setMenu({ title: CONNECT, choices: [],
    body: mac.hosted ? <Connector /> : <Connect mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> });
  const addDevice = () => setMenu({ title: DEVICE, choices: [], body: <Device mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> });
  // The page of the subscription, opened from the question of "Sign Out" or "Delete Account". The question comes again when
  // the page closes, because the person has not left yet.
  const [paying, setPaying] = useState<{ plan: Plan; ask: () => void }>();
  const sheet = (ask: () => void) => (plan: Plan) => setPaying({ plan, ask });
  const cancel = (manage?: () => Promise<unknown>): Choice[] => manage ? [{ text: 'Cancel Subscription', onPress: () => void manage().catch(() => undefined) }] : [];
  const leave = async () => {
    const { note, paid, manage }: Awaited<ReturnType<typeof leaving>> = mac.hosted ? await leaving(mac, sheet(leave)) : { note: 'To come back, pair it with your Mac again.' };
    setMenu({ title: mac.hosted ? `Sign out of ${mac.name}?` : 'Unpair This Phone?', strong: true, note, choices: [
      ...cancel(manage), { text: mac.hosted ? 'Sign Out' : 'Unpair', bad: true, onPress: disconnect }, { text: paid ? 'Stay Signed In' : 'Cancel' }] });
  };
  const undeleted = (error: unknown) => {
    deleting.current = undefined;
    if (error instanceof Unpaired) return void disconnect();
    setMenu({ title: 'Could Not Delete Your Account', strong: true, note: hostedFailure(error), choices: [{ text: 'Try Again', onPress: askDelete }, { text: 'Cancel' }] });
  };
  const askDelete = () => void deletion(mac, sheet(askDelete)).then(({ title, note, company, revision, paid, manage }) => setMenu({ title, strong: true, note,
    choices: [...cancel(manage), { text: company ? 'Delete Account and Company' : DELETE, testID: 'delete-confirm', bad: true, onPress: () => {
      deleting.current = mac.send<{ deleted: boolean }>('DELETE', '/v1/account', { revision });
      deleting.current.then(disconnect, undeleted);
    } }, { text: paid ? 'Keep Account' : 'Cancel' }] })).catch(undeleted);
  const ready = bento !== null;
  useEffect(() => { if (deletes && ready) { onDeletes?.(); if (mac.hosted) askDelete(); } }, [deletes, ready]);
  // A build with no update shows the version of the app. A browser with none shows no version.
  const version = Updates.createdAt ? build() : nativeApplicationVersion && `${nativeApplicationVersion} (${nativeBuildVersion})`;
  const about = [!mac.hosted && mac.name, version && 'Version ' + version].filter(Boolean).join(' · ');
  const company: Choice[] = [{ text: 'Connect an Agent', onPress: connect }, ...(mac.hosted ? [
    { text: INVITE, onPress: () => setMenu({ title: PEOPLE, choices: [], body: <People mac={mac} disconnect={disconnect} loading={<Juggle size={10} />} /> }) },
    { text: DEVICE, onPress: addDevice }, { text: `Sign Out of ${mac.name}`, testID: 'sign-out', bad: true, onPress: leave },
    { text: DELETE, testID: 'delete-account', bad: true, onPress: askDelete },
  ] : [{ text: 'Unpair This Phone', bad: true, onPress: leave }]), ...(about ? [{ text: about }] : [])];

  // Said after the start. The company would be lost with this device.
  const only = fresh && bento !== null;
  useEffect(() => {
    if (only) setMenu({ title: mac.name, strong: true, note: `${mac.name} is only on this device. Add a second one, so you cannot lose it.`,
      choices: [{ text: DEVICE, onPress: addDevice }, { text: 'Later' }] });
  }, [only]);

  const act = (work: Promise<unknown>): void => {
    work.then(changed).catch((error) => setMenu({ title: 'The change was not saved.', note: failureOf(error, mac.hosted), choices: [] }));
  };
  const [saving, setSaving] = useState(false);
  const list = bento ?? latest.current;
  const home = (session: Session) => setMenu({ title: HOME, choices: [],
    body: <HomeSteps title={session.title} request={homeScreen?.pin?.(session.id).catch(() => false)} /> });
  const adopt = (session: Session) => act(add(mac, session.id).then(() => setMenu({ title: session.title, note: 'It is in your widgets.',
    choices: [{ text: HOME, onPress: () => home(session) }, { text: 'Done' }] })));
  // What a person can do with a widget from any list: it goes to the Home Screen from the member's own list.
  const next = (session: Session): Choice => bento?.sessions.some(({ id }) => id === session.id)
    ? { text: HOME, onPress: () => home(session) } : { text: ADD, onPress: () => adopt(session) };
  const actsOf = (session: Session): Choice[] => !bento?.sessions.some(({ id }) => id === session.id) ? [next(session)] : [
    next(session),
    ...(bento.sessions[0].id === session.id ? [] : [{ text: 'Move to Top', onPress: () => act(toTop(mac, bento, session.id)) }]),
    ...(session.pinned ? [] : [{ text: 'Remove from My Widgets', testID: 'menu-Remove from my bento', bad: true, onPress: () => act(remove(mac, session.id)) }]),
  ];
  const hold = (session: Session, view: HostInstance): void => setMenu({ title: session.title, at: cardOf(view), choices: actsOf(session) });

  const drag = useDrag(!saving && !!bento, (id, to) => {
    if (!bento) return;
    const order = moved(bento.sessions.map((s) => s.id), id, to);
    const byId = new Map(bento.sessions.map((s) => [s.id, s]));
    setBento({ ...bento, sessions: order.map((one) => byId.get(one) as Session) });
    setSaving(true);
    act(putOrder(mac, order).finally(() => setSaving(false)));
  }, hold, () => setMenu(null));

  // The card of the open widget in the list, when the person can see it there.
  const { views } = drag, screen = useWindowDimensions();
  const placeOf = useCallback(() => {
    const view = opener.current ?? views.get(open?.id ?? ''), at = view && cardOf(view);
    return at && at.width > 0 && at.x >= 0 && at.x < screen.width && at.y < screen.height && at.y + at.height > 0 ? at : null;
  }, [views, open?.id, screen.width, screen.height]);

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

  const people = bento ? [bento.me, ...bento.people] : [{ id: '', name: '' }];
  const away = people.findIndex(({ id }) => id === shown) > 0;
  const cancelUpdate = useUpdates(!open && !menu && !pulling && !drag.lifted && !away ? bento : null);
  const top = failure !== '' ? 12 : insets.top + 12;
  const alone = !!bento && bento.sessions.every((s) => s.pinned);
  const [agent, setAgent] = useState<boolean>(); // Read once, and only while the list has nothing of this person.
  useEffect(() => { if (alone && agent === undefined) hasAgent(mac).catch(() => false).then(setAgent); }, [mac, alone]);
  const invites = alone && agent !== undefined;

  // The widgets on the Home Screen can change while the app is away. Until the phone answers, nothing is offered.
  const [placed, setPlaced] = useState<Placed[] | null>(homeScreen?.configured ? null : []);
  useEffect(() => { homeScreen?.configured?.().catch(() => []).then(setPlaced); }, [change]);
  useEffect(() => { if (bento && placed && request.current >= 0) keepCopy(bento, placed).catch(() => undefined); }, [bento, placed]);
  const onHome = !placed || !!list && onHomeScreen(list.sessions, placed).some(({ id }) => id === open?.id);
  const mine = (page: Shown) => (
    <View style={{ flex: 1 }}>
      <List page={page} top={top} offset={drag.offset} foot={invites ? invited : page.foot} more={<More testID="company-menu" choices={company} onOpen={(at) => setMenu({ title: mac.name, at, choices: company })} />} sessions={bento && list ? list.sessions : []} pulling={pulling} onRefresh={refresh}
        tile={(session, box) => <Movable key={session.id} session={session} box={box} acts={actsOf(session)} open={open?.id === session.id} onOpen={() => openSession(session)} drag={drag} />}
        ref={drag.scroller} scrollEnabled={drag.lifted === null} onScroll={drag.onScroll}
        onContentSizeChange={(_, h) => { drag.content.value = h; }} onLayout={(e) => { drag.viewport.value = e.nativeEvent.layout.height; }}>
        {bento === null && failure === '' && <Juggle fill />}
      </List>
      {invites && (
        <View pointerEvents="box-none" onLayout={(e) => setInvited(e.nativeEvent.layout.height)} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: page.foot + 4, paddingHorizontal: 16,
          paddingTop: 44, gap: 12, alignItems: 'center', backgroundImage: `linear-gradient(${t.ground}00, ${t.ground} 32px)` }}>
          <Text style={{ color: t.soft, fontSize: 15, textAlign: 'center' }}>{agent ? TRY : MAKE}</Text>
          {!agent && <View style={{ width: '100%', maxWidth: 688 }}><Control tint={t.mine} onPress={connect} style={{ minHeight: 52, borderRadius: 26, paddingHorizontal: 20 }}>
            <Text maxFontSizeMultiplier={1.6} style={{ color: t.onMine, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{CONNECT}</Text>
          </Control></View>}
        </View>
      )}
    </View>
  );
  const theirs = (session: Session, box: Box) => {
    const act = next(session);
    const widget = <Widget session={session} box={box} acts={[act]} open={open?.id === session.id} onOpen={(view) => openSession(session, view)}
      onHold={IOS ? undefined : (view) => setMenu({ title: session.title, at: cardOf(view), choices: [act] })} />;
    return (
      <View key={session.id} style={{ position: 'absolute', left: box.left, top: box.top }}>
        {IOS ? <MenuView shouldOpenOnLongPress style={{ width: box.width, height: box.height + labelHigh() }} {...system([act])}>{widget}</MenuView> : widget}
      </View>
    );
  };
  return (
    <Connection.Provider value={mac}>
      <View onTouchStart={cancelUpdate} style={{ flex: 1, backgroundColor: t.ground }}>
      {failure !== '' && (
        <Pressable testID="band" onPress={changed} accessibilityRole="button" accessibilityHint="Tries again." style={{ backgroundColor: '#d70015', paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: 18 }}>
          <Text numberOfLines={3} style={{ color: '#ffffff', fontSize: 15 }}>
            <Text style={{ fontWeight: '700' }}>Not connected</Text>{`  ${failure}`}
          </Text>
        </Pressable>
      )}
      <View aria-hidden={expanded} {...Platform.OS === 'web' && { inert: expanded }} style={{ flex: 1 }}>
        <Pager people={people} shown={shown} onShow={show} locked={drag.lifted !== null} busy={expanded || menu !== null}>
          {(page) => page.at === 0 ? mine(page) : <Theirs mac={mac} page={page} top={top} change={change} tile={theirs} disconnect={disconnect} />}
        </Pager>
      </View>
      {open !== null && list !== null && (
        <Expanded key={open.id} mac={mac} bento={list} session={open} acts={bento ? actsOf(open) : []} placeOf={placeOf} onMore={(at, choices) => setMenu({ title: open.title, at, choices })} onAdd={() => act(add(mac, open.id))} onHome={onHome ? undefined : home} onGone={gone} onClose={close} />
      )}
      <Menu menu={menu} onClose={() => setMenu(null)} />
      {paying && <Subscription mac={mac} plan={paying.plan} cancels loading={<Juggle size={10} />} onClose={() => { setPaying(undefined); paying.ask(); }} />}
      </View>
    </Connection.Provider>
  );
}

function Root() {
  const t = useTheme();
  const invite = useInvite();
  const [mac, setMac] = useState<Mac | null | undefined>(undefined);
  const [fresh, setFresh] = useState(false);
  const [gone, setGone] = useState(false);
  const [launch, setLaunch] = useState<Launch>({ id: null, saved: null });
  const started = useCallback((made: Mac) => { setFresh(true); setMac(made); }, []);
  useEffect(() => {
    const restore = () => Promise.all([savedMac(), Linking.getInitialURL().catch(() => null), keptCopy().catch(() => null)]).then(([found, url, saved]) => {
      setLaunch({ id: url ? idOfLink(url) : null, saved });
      setMac(found);
      if (found) setGone(false);
    });
    restore();
    if (Platform.OS !== 'web') return;
    const changed = (event: StorageEvent) => { if (event.key === SAVED) restore(); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  // The end of a sign-in on the web, until this browser has its pairing. A browser that is signed in stays so.
  const [ending, setEnding] = useState(takeSigned);
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (!mac) return;
    setEnded(false);
    if (ending) dropSigned(ending);
    setEnding('');
  }, [mac, ending, ended]);
  const scheduling = useRef(Promise.resolve());
  useEffect(() => {
    if (mac === undefined) return;
    scheduling.current = scheduling.current.then(() => scheduleWidgets(mac !== null)).catch(() => undefined);
    // Retry on each unpaired launch if the previous widget write failed.
    if (mac === null) clearWidgets(homeScreen).catch(() => undefined);
  }, [mac]);
  if (mac === undefined) return <View style={{ flex: 1, backgroundColor: t.ground }} />;
  // The widget that the app started for does not open once more.
  const close = () => { setLaunch({ id: null, saved: null }); invite.close(); };
  if (mac === null && ending) return <Ending account={ending} device={THIS} onMac={(made) => { setEnding(''); setMac(made); }} onOver={(over) => { setEnding(''); setEnded(over); }} />;
  if (invite.approval) return <Approval key={invite.approval} request={invite.approval} ended={ended} mac={mac} onMac={setMac} close={close}
    pair={(first, back) => <Pair onMac={setMac} onStart={started} first={first} back={back} />} loading={<Juggle size={12} />} />;
  if (invite.source && mac) return <Source key={invite.source.join()} link={invite.source} mac={mac} onMac={setMac} close={close} loading={<Juggle size={12} />} />;
  if (invite.url && !invite.deletes && !invite.source) return <Invite key={invite.url} url={invite.url} mac={mac} onMac={setMac} onClose={close} />;
  if (mac === null) {
    return RELAY === ''
      ? <View style={{ flex: 1, backgroundColor: t.ground, padding: 28, justifyContent: 'center' }}><Text style={{ color: t.soft, fontSize: 17 }}>{HOSTED ? 'This build has no server, so it reaches no company.' : 'This build has no company, so it reaches no Mac.'}</Text></View>
      : <Pair onMac={setMac} onStart={started} gone={gone} asks={ended ? ENDED : invite.source ? SOURCE : invite.deletes ? DELETES : undefined} />;
  }
  return <Home mac={mac} launch={launch} fresh={fresh} deletes={invite.deletes} onDeletes={invite.close} onUnpaired={(deleted) => { setGone(deleted); setFresh(false); setMac(null); setLaunch({ id: null, saved: null }); }} />;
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
