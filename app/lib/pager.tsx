import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, { interpolateColor, useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useReducedMotion, useScrollOffset, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Person } from './data';
import { Glass } from './glass';
import { useTheme } from './theme';

// Foot is the room that a list leaves at its end, for the dots that float over it and the home indicator.
// `top`: a tap on the status bar scrolls this list to its start.
export interface Shown { person: Person; at: number; width: number; foot: number; near: boolean; active: boolean; top: boolean }

const WEB = Platform.OS === 'web';
const TALL = 32; // The height of the dots, all of it a touch target.
const DOTS = 9; // More people than this show as "3 of 24".
const ONE = { scrollSnapAlign: 'start', scrollSnapStop: 'always' }; // In a browser too, a swipe goes no further than the next list.

// The lists of a company beside each other, one page for each member. A swipe to the side goes to the next one, and so do
// the dots and the arrow keys. The same person stays in view when the people or the width change.
export function Pager({ people, shown, onShow, locked, busy, children }: {
  people: Person[]; shown: string | null; onShow: (id: string) => void; locked: boolean; busy: boolean; children: (page: Shown) => React.ReactNode;
}) {
  const screen = useWindowDimensions();
  const [room, setRoom] = useState({ width: screen.width, height: screen.height });
  const { width } = room;
  const insets = useSafeAreaInsets();
  const bottom = Math.max(12, insets.bottom), foot = bottom + (people.length > 1 ? TALL + 12 : 0);
  const still = useReducedMotion();
  const view = useAnimatedRef<Animated.ScrollView>();
  const at = Math.max(0, people.findIndex(({ id }) => id === shown));
  const settled = useRef({ at: 0, width });
  // Where the dots are: with the finger during a swipe, and on their way after a jump to a list further away.
  const offset = useScrollOffset(view), place = useSharedValue(at);
  useAnimatedReaction(() => offset.value / width, (now, before) => {
    if (now !== before) place.value = before !== null && Math.abs(now - before) > 0.9 ? withTiming(now, { duration: 250 }) : now;
  }, [width]);
  // In the commit itself: a scroll event that comes after it and before a plain effect would look like a list to go back from.
  useLayoutEffect(() => {
    if (settled.current.at === at && settled.current.width === width) return;
    settled.current = { at, width };
    const turn = () => view.current?.scrollTo({ x: at * width, animated: false });
    turn();
    if (Platform.OS !== 'android') return;
    // Android scrolls before it has the wider pages, and stops at the old end (react-native#59832). Two frames later it has them.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(turn); });
    return () => cancelAnimationFrame(frame);
  }, [at, width]);

  const scrolled = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    // The screen turns: the view or its pages still have the old width, and the effect above scrolls.
    if (Math.abs(layoutMeasurement.width - width) > 1 || Math.round(contentSize.width / width) !== people.length) return;
    const next = Math.max(0, Math.min(people.length - 1, Math.round(contentOffset.x / width)));
    if (next === settled.current.at) return;
    settled.current = { at: next, width };
    onShow(people[next].id);
  };
  const go = (to: number) => {
    if (to === at || !people[to]) return;
    if (!still && Math.abs(to - at) === 1) view.current?.scrollTo({ x: to * width, animated: true });
    else onShow(people[to].id);
  };
  useEffect(() => {
    if (!WEB) return;
    const press = (event: KeyboardEvent) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const free = !locked && !busy;
      // With no focus, a browser scrolls the list that was clicked last, also below an open widget.
      if (free || event.target === document.body) event.preventDefault();
      if (free) go(at + step);
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  });

  return (
    <>
      <Animated.ScrollView ref={view} testID="lists" horizontal pagingEnabled scrollsToTop={false} scrollEnabled={!locked && people.length > 1} showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16} onScroll={scrolled} style={[{ flex: 1 }, WEB && { overscrollBehaviorX: 'contain' } as object]}
        onLayout={({ nativeEvent: { layout } }) => setRoom({ width: layout.width, height: layout.height })}>
        {people.map((person, i) => (
          <View key={i === 0 ? 'me' : person.id} testID={`list-${person.id}`} aria-hidden={i !== at} {...WEB && { inert: i !== at }} style={[room, WEB && ONE as object]}>
            {children({ person, at: i, width, foot, near: Math.abs(i - at) <= 1, active: i === at, top: i === at && !busy })}
          </View>
        ))}
      </Animated.ScrollView>
      {people.length > 1 && <Dots people={people} at={at} place={place} bottom={bottom} go={go} jump={(to) => onShow(people[to].id)} />}
    </>
  );
}

// The dot of the list in view is solid. During a swipe, it gives its color to the next one.
function Dot({ i, place }: { i: number; place: SharedValue<number> }) {
  const t = useTheme();
  const style = useAnimatedStyle(() => {
    const near = Math.max(0, 1 - Math.abs(i - place.value));
    return { opacity: 0.5 + 0.5 * near, backgroundColor: interpolateColor(near, [0, 1], [t.soft, t.ink]) };
  }, [i, t.soft, t.ink]);
  return <Animated.View style={[{ width: 8, height: 8, borderRadius: 4 }, style]} />;
}

// Which list this is. The first dot is the member's own. On a phone they work as the page control of iOS: a tap to the
// left or the right of the solid dot goes to the list beside it, and a finger that moves along them goes through the lists.
// A mouse can select each dot.
const STEP = 20, SIDE = 9;
function Dots({ people, at, place, bottom, go, jump }: { people: Person[]; at: number; place: SharedValue<number>; bottom: number; go: (to: number) => void; jump: (to: number) => void }) {
  const t = useTheme();
  const many = people.length > DOTS, count = `${at + 1} of ${people.length}`;
  const name = (i: number) => i === 0 ? 'My Widgets' : people[i].name;
  const from = useRef<number | null>(0); // Where the finger began. Null: it moves along the dots.
  const touch: ViewProps = WEB || many ? {} : {
    hitSlop: { top: 12, bottom: 6, left: 12, right: 12 }, onStartShouldSetResponder: () => true, onResponderTerminationRequest: () => false,
    onResponderGrant: ({ nativeEvent: { locationX } }) => { from.current = locationX; },
    onResponderMove: ({ nativeEvent: { locationX: x } }) => {
      if (from.current !== null && Math.abs(x - from.current) < 8) return;
      from.current = null;
      const to = Math.max(0, Math.min(people.length - 1, Math.floor((x - SIDE) / STEP)));
      if (to === at) return;
      Haptics.selectionAsync().catch(() => undefined);
      jump(to);
    },
    onResponderRelease: ({ nativeEvent: { locationX: x } }) => { if (from.current !== null) go(at + (x > SIDE + STEP * (at + 0.5) ? 1 : -1)); },
  };
  const reader = WEB ? {} : { accessible: true, accessibilityRole: 'adjustable', accessibilityLabel: 'Lists', accessibilityValue: { text: `${name(at)}, ${count}` },
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction: ({ nativeEvent }: { nativeEvent: { actionName: string } }) => go(at + (nativeEvent.actionName === 'increment' ? 1 : -1)) } as const;
  const step = (to: number, sign: string, label: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!people[to]} onPress={() => go(to)} style={{ width: 40, alignItems: 'center' }}>
      <Text allowFontScaling={false} style={{ color: t.soft, opacity: people[to] ? 1 : 0.3, fontSize: 24, lineHeight: TALL, marginTop: -4 }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View testID="dots" {...reader} {...touch} style={{ position: 'absolute', bottom, alignSelf: 'center' }}>
      <View pointerEvents={WEB || many ? 'auto' : 'none'}>
      <Glass style={{ flexDirection: 'row', height: TALL, borderRadius: TALL / 2, paddingHorizontal: many ? 0 : SIDE }}>
      {many ? <>{step(at - 1, '‹', 'Previous list')}<Text maxFontSizeMultiplier={1.6} style={{ color: t.soft, fontSize: 13, fontWeight: '600' }}>{count}</Text>{step(at + 1, '›', 'Next list')}</> : people.map((person, i) => (
        <Pressable key={person.id} accessibilityRole="button" accessibilityLabel={name(i)} aria-current={i === at ? 'page' : undefined} onPress={() => go(i)} style={{ width: STEP, alignItems: 'center', paddingVertical: 12 }}>
          <Dot i={i} place={place} />
        </Pressable>
      ))}
      </Glass>
      </View>
    </View>
  );
}
