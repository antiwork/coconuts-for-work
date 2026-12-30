// The choice of seats on a phone, a step in the sheet of People. The store buys and cancels (purchases.ts).
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Linking, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Control } from './glass';
import { Button, Quiet } from './invite';
import { enoughAt, onButton, persons, seatsOf } from './plan';
import type { Offer } from './purchases';
import { useTheme } from './theme';

// A step in a sheet gives the sheet its title and its way back while it is on the screen. No `back`: it must wait.
export interface Step { title: string; back?: () => void }
export const Steps = createContext<(step?: Step) => void>(() => undefined);

// What the stores ask for beside a price. It is small, and its target is 44 px high.
function Small({ text, onPress, link, testID, disabled }: { text: string; onPress: () => void; link?: boolean; testID?: string; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole={link ? 'link' : 'button'} disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, opacity: pressed || disabled ? 0.65 : 1 })}>
      <Text style={{ color: t.soft, fontSize: 13, lineHeight: 16, fontWeight: '600', textAlign: 'center' }}>{text}</Text>
    </Pressable>
  );
}

function Change({ more, value, off, change, testID }: { more?: boolean; value: string; off: boolean; change: () => void; testID: string }) {
  const t = useTheme();
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const latest = useRef(change);
  useEffect(() => { latest.current = change; });
  const stop = () => clearInterval(timer.current);
  useEffect(() => stop, []);
  // It is never `disabled`: a button that turns off under the finger may not hear that the hold ended.
  return (
    <Control testID={testID} accessibilityLabel={more ? 'More seats' : 'Fewer seats'} accessibilityValue={{ text: value }} accessibilityState={{ disabled: off }}
      onPress={change} onLongPress={() => { stop(); timer.current = setInterval(() => latest.current(), 90); }} onPressOut={stop}
      style={{ width: 52, height: 52, borderRadius: 26 }}>
      {(more ? ['0deg', '90deg'] : ['0deg']).map((rotate) => <View key={rotate} style={{ position: 'absolute', width: 18, height: 2.5, borderRadius: 2,
        backgroundColor: t.ink, opacity: off ? 0.3 : 1, transform: [{ rotate }] }} />)}
    </Control>
  );
}

// `inside`: `people` in words. `seats`: paid now, 0 for a first purchase. `next`: the seats of the next month, when the payer
// already chose fewer. `start`: the seats that it opens with.
export function Seats({ company, people, inside, start, seats: paid, next, offers, there, apple, busy, error, terms, privacy, onBuy, onManage, onRestore, onBack }: {
  company: string; people: number; inside: string; start: number; seats: number; next?: number; offers: Offer[]; there: string; apple: boolean;
  busy?: 'buy' | 'restore'; error?: string; terms: string; privacy: string;
  onBuy: (offer: Offer) => void; onManage: () => void; onRestore: () => void; onBack: () => void;
}) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const show = useContext(Steps);
  // Before the screen draws, so that the title and the words change together.
  useLayoutEffect(() => { show({ title: 'Seats', back: busy ? undefined : onBack }); return () => show(); }, [show, busy, onBack]);
  const [at, set] = useState(() => enoughAt(offers, Math.max(start, paid)));
  const last = offers.length - 1, offer = offers[at], { seats, price } = offer, enough = offers[enoughAt(offers, people)].seats;
  const move = (by: number) => { if (!busy) set((now) => Math.min(last, Math.max(0, now + by))); };
  const same = seats === paid, chosen = seats === next, idle = same ? !next : chosen;
  const without = people > seats ? ` ${persons(people - seats)} will have no seat.` : '';
  const note = same ? next ? `Your next month starts with ${seatsOf(next)}.\nYou can still keep ${paid}.` : `You have ${seatsOf(paid)}. Change them with − and +.`
    : seats < paid ? `${chosen ? 'You chose this. It' : 'This'} starts with your next month. Until then you keep ${seatsOf(paid)}.${without && ` Then${without}`}`
    : apple ? `You pay ${price} today and your month starts again. Apple gives back the unused part of the old price.`
    : 'Today you pay only the difference for the rest of this month. The date of the next payment stays the same.';
  const act = busy === 'buy' ? `Opening ${there}…` : !paid ? 'Subscribe' : !same ? `Change to ${onButton(seatsOf(seats))}`
    : next ? `Keep ${onButton(seatsOf(paid))}` : 'Change Seats';
  const soft = { color: t.soft, fontSize: 15, lineHeight: 20, textAlign: 'center' } as const;
  const value = `${seatsOf(seats)}, ${price} a month`;
  return (
    <View testID="seats" style={{ gap: 16 }}>
      <Text style={soft}>{`One seat for each person in ${company}.\n${inside}.${!paid && without || (enough > people ? ` The next size is ${seatsOf(enough)}.` : '')}`}</Text>
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
          <Change testID="seats-less" value={value} off={!!busy || at <= 0} change={() => move(-1)} />
          <Text testID="seats-count" accessibilityLiveRegion="polite" accessibilityLabel={seatsOf(seats)} maxFontSizeMultiplier={1.6}
            style={{ color: t.ink, fontSize: 28, lineHeight: 32, fontWeight: '700', textAlign: 'center', minWidth: 80, fontVariant: ['tabular-nums'] }}>{seats}</Text>
          <Change testID="seats-more" more value={value} off={!!busy || at >= last} change={() => move(1)} />
        </View>
        <Text testID="seats-total" style={{ color: t.ink, fontSize: 20, lineHeight: 24, fontWeight: '600', textAlign: 'center' }}>{`${price} a month`}</Text>
        {/* Room for three lines: the sheet of Android stands on its bottom, so a longer note would move + away from the finger. */}
        {paid > 0 && <View style={{ minHeight: 60 * fontScale }}><Text testID="seats-note" style={soft}>{note}</Text></View>}
      </View>
      <View style={{ gap: 12 }}>
        <Button text={act} onPress={() => onBuy(offer)} secondary={idle} disabled={!!busy || idle} />
        {!!error && <Text testID="seats-error" accessibilityRole="alert" style={{ ...soft, color: t.bad }}>{error}</Text>}
        {/* Not "Cancel in the App Store": under "Change to 5 Seats" that reads as a way out of the change. */}
        {paid > 0 && <Quiet testID="seats-manage" text="Cancel Subscription" disabled={!!busy} onPress={onManage} />}
      </View>
      <View style={{ gap: 4 }}>
        <Text style={{ ...soft, fontSize: 13, lineHeight: 16 }}>
          {`Coconuts for Work is a monthly subscription with one seat for each person. It renews each month until you cancel it in ${there}.`}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
          <Small testID="seats-restore" text={busy === 'restore' ? 'Restoring…' : 'Restore Purchase'} disabled={!!busy} onPress={onRestore} />
          <Small text="Terms" link onPress={() => void Linking.openURL(terms)} />
          <Small text="Privacy" link onPress={() => void Linking.openURL(privacy)} />
        </View>
      </View>
    </View>
  );
}
