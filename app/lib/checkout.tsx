// How a company pays: the price before it starts, its plan in the People panel, and then a page of the store in a sheet, or
// on a phone the choice of seats.
import React, { useEffect, useReducer, useRef, useState } from 'react';
import { applicationId } from 'expo-application';
import { requireOptionalNativeModule } from 'expo';
import { AppState, Linking, Modal, Platform, Pressable, Text, View, type HostInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Quiet } from './invite';
import type { Mac } from './mac';
import { FREE, PRICE, THERE, askAgain, buy, inside, paid, readPlan, restore, said, waiting, type Plan } from './plan';
import { shopOf } from './purchases';
import { Seats } from './seats';
import { useTheme, type Theme } from './theme';

const web = Platform.OS === 'web';
// The usual heights of the pages of the store. The sheet has them from the start, so it does not move when the page is there.
// `question`: the page of the subscription when it opens with the question whether to cancel.
const HIGH = { checkout: 554, subscription: 517, question: 287 };

// The look of this app for the pages of the store. The names are those of Stripe's Appearance API, and the store adds three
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
    {FREE ? `Free for ${FREE} ${FREE === 1 ? 'day' : 'days'}.\nThen a company pays ${price} a month per person.`
      : `A company pays ${price} a month for ${web ? 'each' : 'one'} person.`}</Text> : null;
}

// What a page of the store says.
type Heard = { type: 'loaded' | 'ready' | 'expired' | 'updated' | 'cancelled' | 'ended' | 'confirmation_sent' } | { type: 'height'; height: number }
  | { type: 'purchase'; sales: { id: string; permalink: string }[] };

// A page of the store in a sheet. It tells this one when it starts, how high it is, when it is complete, and what the person
// did. Its messages prove nothing: the server asks the store. `address` can be open for a short time only, so a page that
// expired gets a new one. `tab`: the same page outside of the app.
function StorePage({ name, title, says, high, late, address, tab, loading, onHear, onClose }: {
  name: string; title: string; says: string; high: number; late: string; address: () => Promise<string>; tab: string;
  loading: React.ReactNode; onHear: (data: Heard) => void; onClose: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<'loading' | 'late' | 'open'>('loading');
  const [height, setHeight] = useState(high);
  const [src, setSrc] = useState<string>();
  const [starts, start] = useReducer((count: number) => count + 1, 0);
  const [turn, again] = useReducer((count: number) => count + 1, 0);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let closed = false;
    setState('loading');
    setSrc(undefined);
    const slow = setTimeout(() => setState((now) => now === 'loading' ? 'late' : now), 15_000);
    address().then((url) => { if (!closed) setSrc(`${url}&embed=true#appearance=${encodeURIComponent(JSON.stringify(look(t)))}`); },
      () => { if (!closed) setState('late'); });
    return () => { closed = true; clearTimeout(slow); };
  }, [turn]);
  useEffect(() => {
    if (!src) return;
    const hear = ({ source, origin, data }: MessageEvent<Heard>) => {
      if (source !== frame.current?.contentWindow || origin !== new URL(src).origin) return;
      if (data?.type === 'loaded') start();
      else if (data?.type === 'height') setHeight(Math.ceil(data.height));
      else if (data?.type === 'ready') setState('open');
      else if (data?.type === 'expired') {
        window.removeEventListener('message', hear); // This page still tells that it is complete.
        if (state === 'open') return again();
        setSrc(undefined);
        setState('late');
      } else if (data) onHear(data);
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [src, state]);
  // A new look goes in a message: a new address would empty a form that is half filled in.
  useEffect(() => { if (src && starts) frame.current?.contentWindow?.postMessage({ type: 'appearance', appearance: look(t) }, new URL(src).origin); }, [t, starts]);
  // The most height comes from the layout: the height of the window shrinks with the keyboard, and the sheet would go below it.
  // A press outside does nothing here, because it would lose a form that is half filled in.
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)', paddingTop: insets.top }}>
        <View testID="checkout" style={{ backgroundColor: t.ground, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, paddingBottom: insets.bottom + 16, gap: 8,
          width: '100%', maxWidth: 488, maxHeight: '100%', alignSelf: 'center' }}>
          <View style={{ paddingBottom: 8, paddingHorizontal: 72, gap: 4 }}>
            <Text accessibilityRole="header" numberOfLines={2} style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600', textAlign: 'center' }}>{title}</Text>
            <Text numberOfLines={1} style={{ color: t.soft, fontSize: 13, textAlign: 'center' }}>{new URL(tab).host} {says}</Text>
            <Pressable testID="checkout-close" accessibilityRole="button" onPress={onClose} style={({ pressed }) => ({
              position: 'absolute', top: 0, right: 0, bottom: 0, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, opacity: pressed ? 0.65 : 1 })}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </View>
          <View style={{ height: { loading: high, late: undefined, open: height }[state], flexShrink: 1, backgroundColor: t.card, borderRadius: 16, overflow: 'hidden' }}>
            {/* A blocked frame is white, and its corners would shine around the words above it. */}
            {src && <iframe ref={frame} src={src} title={name} allow="payment" style={{
              position: 'absolute', width: '100%', height: '100%', border: 0, colorScheme: t.scheme, opacity: state === 'late' ? 0 : 1 }} />}
            {state === 'loading' && <View style={{ flex: 1, backgroundColor: t.card, alignItems: 'center', justifyContent: 'center' }}>{loading}</View>}
            {state === 'late' && <View testID="checkout-late" style={{ padding: 16, gap: 16 }}>
              <Text accessibilityRole="alert" style={{ color: t.ink, fontSize: 15, lineHeight: 20, textAlign: 'center' }}>{late}</Text>
              <Button text="Open in New Tab" onPress={() => { void Linking.openURL(tab); onClose(); }} />
            </View>}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const Checkout = ({ company, buy, loading, onSale, onClose }: {
  company: string; buy: string; loading: React.ReactNode; onSale: (sale: string) => void; onClose: () => void;
}) => <StorePage name="Checkout" title={`Pay for ${company}`} says="takes the payment" high={HIGH.checkout} late="The checkout did not open."
  address={async () => buy} tab={buy} loading={loading} onClose={onClose} onHear={(data) => {
    const sale = data.type === 'purchase' && data.sales.find(({ permalink }) => permalink === new URL(buy).searchParams.get('product'));
    if (sale) onSale(sale.id);
  }} />;

// The page of the subscription, for the person who pays: its seats, its card, its end. `people`: the seats to choose from the
// start. `cancels`: it opens with the question whether to cancel. A change closes it with the new plan. A new card changes no plan,
// so then it stays open with the answer of the store.
export function Subscription({ mac, plan, people, cancels, loading, onClose }: {
  mac: Mac; plan: Plan; people?: number; cancels?: boolean; loading: React.ReactNode; onClose: (now?: Plan) => void;
}) {
  const [asks, ask] = useState(0); // How often to ask the server before it is clear that no plan changed.
  useEffect(() => {
    if (!asks) return;
    let closed = false, timer: ReturnType<typeof setTimeout>;
    const told = ({ seats, until, next }: Plan) => JSON.stringify([seats, until, next]);
    mac.send<Plan>('POST', '/v1/plan', {}).catch(() => plan).then((now) => {
      if (closed) return;
      if (told(now) !== told(plan)) onClose(now);
      else timer = setTimeout(ask, 3000, asks - 1);
    });
    return () => { closed = true; clearTimeout(timer); };
  }, [asks]);
  // The store asks by email before a change that costs more, and the person confirms in another tab. Look when they come back.
  const [emailed, setEmailed] = useState(false);
  useEffect(() => {
    if (!emailed) return;
    const back = () => { if (!document.hidden) ask(4); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [emailed]);
  return <StorePage name="Subscription" title={`Subscription for ${mac.name}`} says="takes the payments" high={cancels ? HIGH.question : HIGH.subscription}
    late="The page did not open here. A new tab emails you a link first."
    address={() => mac.send<{ manage: string }>('POST', '/v1/plan/manage', {})
      .then(({ manage }) => `${manage}&noun=subscription${cancels ? '&step=cancel' : ''}${people ? `&quantity=${people}` : ''}`)}
    tab={plan.manage!} loading={loading} onClose={() => onClose()} onHear={({ type }) => {
      if (type === 'confirmation_sent') setEmailed(true);
      else if (type === 'updated' || type === 'cancelled' || type === 'ended') ask(4);
    }} />;
}

// In the People panel, above the list. Only the lead and the person who pays see it. The panel keeps the plan, because its
// other parts change with the seats too: see `opening` for the first one. `choosing`: the choice of seats takes the whole
// panel, and starts with so many.
export function Membership({ mac, plan, setPlan, choosing, choose, loading }: {
  mac: Mac; plan: Plan | null; setPlan: (plan: Plan | null) => void; choosing?: number; choose: (start?: number) => void; loading: React.ReactNode;
}) {
  const t = useTheme();
  const [busy, setBusy] = useState<'buy' | 'restore'>();
  const [error, setError] = useState('');
  const [wait, setWait] = useState(() => waiting(mac));
  const [buying, setBuying] = useState<string>(); // The address of the open checkout. A new one would empty its form.
  const [managed, setManaged] = useState<{ plan: Plan; people?: number }>(); // The plan that the open page of the subscription changes.
  const region = useRef<HostInstance>(null);
  const [turn, again] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    let closed = false, timer: ReturnType<typeof setTimeout>;
    (!turn && plan ? Promise.resolve(plan) : readPlan(mac, shop)).then((now) => {
      if (closed) return;
      setPlan(now);
      if (!now?.offers?.length) choose(); // Another store has the membership now.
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
  // The button that opened the sheet can be gone when it closes. Then the words of the box have the focus.
  const sheet = !!(buying || managed);
  useEffect(() => sheet ? () => { if (document.activeElement === document.body) region.current?.focus(); } : undefined, [sheet]);

  const words = wait ?? (plan ? said(plan, here) : undefined), quiet = words?.quiet, name = shop && plan?.[shop.store];
  // The App Store opens in the app, so this ends when it closes.
  const manage = () => void (web ? Linking.openURL(plan!.manage!) : shop!.manage(plan?.mine?.product)).then(() => { choose(); again(); }, () => undefined);
  const press = () => words?.seats ? choose(plan?.offers?.length && (plan.want ?? plan.people)) : !web || plan?.manage && !plan.payer ? manage()
    : plan?.payer ? setManaged({ plan, people: words?.more ? plan.want ?? plan.people : undefined }) : setBuying(plan?.buy);
  const back = () => {
    setBuying(undefined);
    setManaged(undefined);
    again();
  };
  // `work` answers whether something changed. Then the panel comes back, and it asks the server.
  const run = (what: 'buy' | 'restore', work: () => Promise<boolean>) => {
    setBusy(what);
    setError('');
    work().then((changed) => {
      if (!changed) return;
      setWait(waiting(mac));
      choose();
      again();
    }).catch((e: Error) => setError(e.message)).finally(() => setBusy(undefined));
  };
  if (choosing && shop && name && plan?.offers?.length) return <Seats company={mac.name} people={plan.people} inside={inside(plan)} start={choosing} seats={plan.seats} next={plan.next?.seats}
    offers={plan.offers} there={THERE[shop.store]} apple={shop.store === 'apple'} busy={busy} error={error} terms={SITE + '/terms'} privacy={SITE + '/privacy'}
    onManage={manage} onRestore={() => run('restore', () => restore(mac, shop))} onBack={() => { setError(''); choose(); }}
    onBuy={(offer) => run('buy', () => buy(mac, shop, plan, offer, name))} />;
  return <>
    {words && <View testID="plan" style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.faint, paddingTop: 14, paddingBottom: quiet || words.more ? 8 : 14, gap: quiet ? 8 : 12, marginBottom: -16 }}>
      <View ref={region} tabIndex={-1} accessibilityLiveRegion="polite" style={{ gap: 2, outlineStyle: 'solid', outlineWidth: 0 }}>
        <Text testID="plan-title" style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600' }}>{words.title}</Text>
        {words.line && <Text testID="plan-line" style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{words.line}</Text>}
      </View>
      {words.act && (quiet ? <Quiet testID="plan-change" text={words.act} onPress={press} />
        : <View testID="plan-act"><Button text={words.act} onPress={press} secondary={!plan?.full} /></View>)}
      {words.more && <Quiet testID="plan-change" text={words.more} onPress={() => web ? setManaged({ plan: plan! }) : choose(plan!.seats)} />}
    </View>}
    {buying && <Checkout company={mac.name} buy={buying} loading={loading} onClose={back}
      onSale={(sale) => { paid.set(mac, { sale, at: Date.now() }); setWait(waiting(mac)); back(); }} />}
    {managed && <Subscription mac={mac} {...managed} loading={loading} onClose={(now) => { if (now) setPlan(now); back(); }} />}
  </>;
}
