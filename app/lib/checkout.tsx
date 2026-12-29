// How a company pays: the price before it starts, its plan in the People panel, and then the checkout of the store in a
// sheet, or on a phone the choice of seats.
import React, { useEffect, useReducer, useRef, useState } from 'react';
import { applicationId } from 'expo-application';
import { requireOptionalNativeModule } from 'expo';
import { AppState, Linking, Modal, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Quiet } from './invite';
import type { Mac } from './mac';
import { PRICE, THERE, askAgain, paid, readPlan, restore, said, waiting, type Plan } from './plan';
import { shopOf } from './purchases';
import { Seats } from './seats';
import { useTheme, type Theme } from './theme';

const web = Platform.OS === 'web';
const FORM = 554; // The usual height of the form. The sheet has it from the start, so it does not move when the form is there.

// The look of this app for the form of the store. The names are those of Stripe's Appearance API, and the store adds three
// parts of its own: the page, its second button and its alert.
const look = (t: Theme) => ({
  theme: t.scheme === 'dark' ? 'night' : 'stripe',
  layout: 'compact', labels: 'floating',
  variables: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', fontSizeBase: '17px', fontSizeSm: '15px',
    colorPrimary: t.mine, colorBackground: t.card, colorBorder: t.faint, colorDanger: t.bad,
    colorText: t.ink, colorTextSecondary: t.soft, colorTextPlaceholder: t.soft, iconColor: t.soft,
    borderRadius: '16px', gridRowSpacing: '12px', gridColumnSpacing: '12px', focusOutline: `2px solid ${t.ink}`, focusBoxShadow: 'none',
  },
  rules: {
    '.Page': { padding: '16px' },
    '.Label': { fontWeight: '400', color: t.soft },
    '.Label--resting': { fontSize: '17px', lineHeight: '21px' },
    '.Label--floating': { fontSize: '13px', lineHeight: '16px', padding: '0', opacity: '1' },
    '.Input': { backgroundColor: t.faint, border: '0 solid transparent', boxShadow: 'none', padding: '6px 16px', fontSize: '17px', lineHeight: '24px' },
    '.Input:autofill': { boxShadow: `inset 0 0 0 99px ${t.faint}` },
    '.Input--invalid': { outline: `2px solid ${t.bad}`, color: t.ink, boxShadow: 'none' },
    '.Error': { fontSize: '13px', lineHeight: '16px', color: t.bad, marginTop: '4px', paddingLeft: '16px' },
    '.CheckboxInput': { backgroundColor: t.card, border: `1.5px solid ${t.soft}`, borderRadius: '6px' },
    '.CheckboxInput--checked': { backgroundColor: t.mine, borderColor: t.mine },
    '.CheckboxLabel': { fontSize: '15px', color: t.ink },
    '.Button': { backgroundColor: t.mine, color: t.onMine, border: 'none', boxShadow: 'none', borderRadius: '26px', padding: '16px', marginTop: '4px', fontSize: '17px', lineHeight: '20px', fontWeight: '600' },
    '.Button:active, .Button:disabled': { opacity: '0.65' },
    '.SecondaryButton': { backgroundColor: t.faint, color: t.ink, border: 'none', borderRadius: '26px', padding: '16px', fontSize: '17px', lineHeight: '20px', fontWeight: '600' },
    '.Alert': { backgroundColor: 'transparent', color: t.bad, border: 'none', boxShadow: 'none', padding: '0', fontSize: '15px', lineHeight: '20px' },
    '.TermsText': { fontSize: '13px', lineHeight: '16px', color: t.soft },
    '.TermsLink': { color: t.soft },
  },
});

// An app from before this module still gets updates over the air. It has no store to ask, and neither has a browser.
const iap = process.env.EXPO_OS !== 'web' && requireOptionalNativeModule('ExpoIap') ? require('expo-iap') as typeof import('expo-iap') : undefined;
export const shop = iap && shopOf(iap, applicationId!, Platform.OS === 'ios' ? 'apple' : 'google');
export const here = web ? 'web' : shop?.store;
const SITE = process.env.EXPO_PUBLIC_COCONUTS_SITE ?? '';

// A phone says the price of its own store, and nothing without it.
export function Price() {
  const t = useTheme();
  const [price, setPrice] = useState(web ? PRICE : '');
  useEffect(() => {
    if (PRICE) shop?.offers().then(([one]) => { if (one?.seats === 1) setPrice(one.price); }).catch(() => undefined);
  }, []);
  return price ? <Text testID="plan-price" style={{ color: t.soft, fontSize: 15, lineHeight: 20, textAlign: 'center' }}>
    {`A company pays ${price} a month for ${web ? 'each' : 'one'} person.`}</Text> : null;
}

// The checkout tells this page when it starts, how high it is, when its form is complete, and each sale. Its messages prove
// nothing: the server asks the store.
function Checkout({ company, buy, loading, onSale, onClose }: {
  company: string; buy: string; loading: React.ReactNode; onSale: (sale: string) => void; onClose: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<'loading' | 'late' | 'open'>('loading');
  const [height, setHeight] = useState(FORM);
  const [starts, start] = useReducer((count: number) => count + 1, 0);
  const [src] = useState(() => `${buy}&embed=true#appearance=${encodeURIComponent(JSON.stringify(look(t)))}`);
  const frame = useRef<HTMLIFrameElement>(null);
  const store = new URL(buy);
  useEffect(() => {
    const late = setTimeout(() => setState((now) => now === 'loading' ? 'late' : now), 15_000);
    const hear = ({ source, origin, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || origin !== store.origin) return;
      if (data?.type === 'loaded') start();
      if (data?.type === 'height') setHeight(Math.ceil(data.height));
      if (data?.type === 'ready') setState('open');
      const sale = data?.type === 'purchase' && data.sales.find((one: { permalink: string }) => one.permalink === store.searchParams.get('product'));
      if (sale) onSale(sale.id);
    };
    window.addEventListener('message', hear);
    return () => { clearTimeout(late); window.removeEventListener('message', hear); };
  }, []);
  // A new look goes in a message: a new address would empty a form that is half filled in.
  useEffect(() => { if (starts) frame.current?.contentWindow?.postMessage({ type: 'appearance', appearance: look(t) }, store.origin); }, [t, starts]);
  // The most height comes from the layout: the height of the window shrinks with the keyboard, and the sheet would go below it.
  // A press outside does nothing here, because it would lose a form that is half filled in.
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)', paddingTop: insets.top }}>
        <View testID="checkout" style={{ backgroundColor: t.ground, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 12, paddingBottom: insets.bottom + 12, gap: 8,
          width: '100%', maxWidth: 488, maxHeight: '100%', alignSelf: 'center' }}>
          <View style={{ paddingVertical: 10, paddingHorizontal: 72, gap: 4 }}>
            <Text accessibilityRole="header" numberOfLines={1} style={{ color: t.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' }}>Pay for {company}</Text>
            <Text numberOfLines={1} style={{ color: t.soft, fontSize: 13, textAlign: 'center' }}>{store.host} takes the payment</Text>
            <Pressable testID="checkout-close" accessibilityRole="button" onPress={onClose} style={({ pressed }) => ({
              position: 'absolute', top: 0, right: 0, bottom: 0, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, opacity: pressed ? 0.65 : 1 })}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </View>
          <View style={{ height: { loading: FORM, late: undefined, open: height }[state], flexShrink: 1, backgroundColor: t.card, borderRadius: 16, overflow: 'hidden' }}>
            {/* A blocked frame is white, and its corners would shine around the words above it. */}
            <iframe ref={frame} src={src} title="Checkout" allow="payment" style={{
              position: 'absolute', width: '100%', height: '100%', border: 0, colorScheme: t.scheme, opacity: state === 'late' ? 0 : 1 }} />
            {state === 'loading' && <View style={{ flex: 1, backgroundColor: t.card, alignItems: 'center', justifyContent: 'center' }}>{loading}</View>}
            {state === 'late' && <View testID="checkout-late" style={{ padding: 16, gap: 16 }}>
              <Text accessibilityRole="alert" style={{ color: t.ink, fontSize: 15, lineHeight: 20, textAlign: 'center' }}>The checkout did not open.</Text>
              <Button text="Open in New Tab" onPress={() => { void Linking.openURL(buy); onClose(); }} />
            </View>}
          </View>
        </View>
      </View>
    </Modal>
  );
}

// In the People panel, above the list. Only the lead and the person who pays see it. `first`: see `opening`. The choice of
// seats takes the whole panel.
export function Membership({ mac, first, choosing, choose, loading }: {
  mac: Mac; first: Plan | null; choosing: boolean; choose: (on: boolean) => void; loading: React.ReactNode;
}) {
  const t = useTheme();
  const [plan, setPlan] = useState(first);
  const [busy, setBusy] = useState<'buy' | 'restore'>();
  const [error, setError] = useState('');
  const [wait, setWait] = useState(() => waiting(mac));
  const [buying, setBuying] = useState<string>(); // The address of the open checkout. A new one would empty its form.
  const [turn, again] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    let closed = false, timer: ReturnType<typeof setTimeout>;
    (!turn && first ? Promise.resolve(first) : readPlan(mac, shop)).then((now) => {
      if (closed) return;
      setPlan(now);
      if (!now?.offers?.length) choose(false); // Another store has the membership now.
      return now;
    }).catch(() => undefined).then((now) => {
      if (closed) return;
      setWait(waiting(mac));
      const later = askAgain(mac, now);
      if (later) timer = setTimeout(again, later);
    });
    return () => { closed = true; clearTimeout(timer); };
  }, [mac, turn]);
  useEffect(() => {
    const active = AppState.addEventListener('change', (state) => { if (state === 'active') again(); });
    return () => active.remove();
  }, []);

  const words = wait ?? (plan ? said(plan, here) : undefined), quiet = words?.quiet, name = shop && plan?.[shop.store];
  // The App Store opens in the app, so this ends when it closes.
  const manage = () => void (web ? Linking.openURL(plan!.manage!) : shop!.manage(plan?.mine?.product)).then(() => { choose(false); again(); }, () => undefined);
  const press = () => words?.seats ? choose(!!plan?.offers?.length) : web && !plan?.manage ? setBuying(plan?.buy) : manage();
  // `work` answers whether something changed. Then the panel comes back, and it asks the server.
  const run = (what: 'buy' | 'restore', work: () => Promise<boolean>) => {
    setBusy(what);
    setError('');
    work().then((changed) => {
      if (!changed) return;
      setWait(waiting(mac));
      choose(false);
      again();
    }).catch((e: Error) => setError(e.message)).finally(() => setBusy(undefined));
  };
  if (choosing && shop && name && plan?.offers?.length) return <Seats company={mac.name} people={plan.people} seats={plan.seats} next={plan.next?.seats}
    offers={plan.offers} there={THERE[shop.store]} apple={shop.store === 'apple'} busy={busy} error={error} terms={SITE + '/terms'} privacy={SITE + '/privacy'}
    onManage={manage} onRestore={() => run('restore', () => restore(mac, shop))} onBack={() => { setError(''); choose(false); }}
    onBuy={(offer) => run('buy', async () => {
      const end = await shop.buy(offer, name);
      if (end !== 'closed' && offer.seats > plan.seats) paid.set(mac, { at: Date.now(), made: offer.seats, waits: end === 'waits' });
      return end !== 'closed';
    })} />;
  return <>
    {words && <View testID="plan" style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.faint, paddingTop: 14, paddingBottom: quiet ? 8 : 14, gap: quiet ? 8 : 12, marginBottom: -16 }}>
      <View accessibilityLiveRegion="polite" style={{ gap: 2 }}>
        <Text testID="plan-title" style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600' }}>{words.title}</Text>
        {words.line && <Text testID="plan-line" style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{words.line}</Text>}
      </View>
      {words.act && (quiet ? <Quiet testID="plan-change" text={words.act} onPress={press} />
        : <View testID="plan-act"><Button text={words.act} onPress={press} secondary /></View>)}
    </View>}
    {buying && <Checkout company={mac.name} buy={buying} loading={loading} onClose={() => { setBuying(undefined); again(); }}
      onSale={(sale) => { paid.set(mac, { sale, at: Date.now() }); setWait(waiting(mac)); setBuying(undefined); again(); }} />}
  </>;
}
