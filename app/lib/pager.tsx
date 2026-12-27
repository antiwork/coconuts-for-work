import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Person } from './data';
import { useTheme } from './theme';

// Foot is the height at the bottom that the dots and the home indicator cover. A list goes below them and ends clear of them.
export interface Shown { person: Person; at: number; width: number; foot: number; near: boolean; active: boolean }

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
  const view = useRef<ScrollViewInstance>(null);
  const at = Math.max(0, people.findIndex(({ id }) => id === shown));
  const settled = useRef({ at: 0, width });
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
      <ScrollView ref={view} testID="lists" horizontal pagingEnabled scrollEnabled={!locked && people.length > 1} showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16} onScroll={scrolled} style={[{ flex: 1 }, WEB && { overscrollBehaviorX: 'contain' } as object]}
        onLayout={({ nativeEvent: { layout } }) => setRoom({ width: layout.width, height: layout.height })}>
        {people.map((person, i) => (
          <View key={i === 0 ? 'me' : person.id} testID={`list-${person.id}`} aria-hidden={i !== at} {...WEB && { inert: i !== at }} style={[room, WEB && ONE as object]}>
            {children({ person, at: i, width, foot, near: Math.abs(i - at) <= 1, active: i === at })}
          </View>
        ))}
      </ScrollView>
      {people.length > 1 && <Dots people={people} at={at} bottom={bottom} go={go} />}
    </>
  );
}

// Which list this is. The first dot is the member's own. They float over the list, on the colour of the ground.
function Dots({ people, at, bottom, go }: { people: Person[]; at: number; bottom: number; go: (to: number) => void }) {
  const t = useTheme();
  const many = people.length > DOTS, place = `${at + 1} of ${people.length}`;
  const name = (i: number) => i === 0 ? 'My widgets' : people[i].name;
  const reader = WEB ? {} : { accessible: true, accessibilityRole: 'adjustable', accessibilityLabel: 'Lists', accessibilityValue: { text: `${name(at)}, ${place}` },
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction: ({ nativeEvent }: { nativeEvent: { actionName: string } }) => go(at + (nativeEvent.actionName === 'increment' ? 1 : -1)) } as const;
  const step = (to: number, sign: string, label: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!people[to]} onPress={() => go(to)} style={{ width: 40, alignItems: 'center' }}>
      <Text allowFontScaling={false} style={{ color: t.soft, opacity: people[to] ? 1 : 0.3, fontSize: 24, lineHeight: TALL, marginTop: -4 }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View testID="dots" {...reader} pointerEvents="box-none" style={[{ position: 'absolute', bottom, alignSelf: 'center', flexDirection: 'row', alignItems: 'center',
      height: TALL, borderRadius: TALL / 2, paddingHorizontal: many ? 0 : 5, backgroundColor: `${t.ground}E6` }, WEB && { backdropFilter: 'blur(12px)' } as object]}>
      {many ? <>{step(at - 1, '‹', 'Previous list')}<Text maxFontSizeMultiplier={1.6} style={{ color: t.soft, fontSize: 13, fontWeight: '600' }}>{place}</Text>{step(at + 1, '›', 'Next list')}</> : people.map((person, i) => (
        <Pressable key={person.id} accessibilityRole="button" accessibilityLabel={name(i)} aria-current={i === at ? 'page' : undefined} onPress={() => go(i)} style={{ paddingHorizontal: 9, paddingVertical: 12 }}>
          <View style={{ width: i === at ? 20 : 8, height: 8, borderRadius: 4, backgroundColor: i === at ? t.ink : t.soft, opacity: i === at ? 1 : 0.75 }} />
        </Pressable>
      ))}
    </View>
  );
}
