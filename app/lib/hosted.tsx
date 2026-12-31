// The screens of a company with no Mac: start one, its people, another device, leaving.
import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, Share, Text, TextInput, View } from 'react-native';
import { Button, Copy, PhoneCode, Quiet, Sheet, Title, deadline, mobile } from './invite';
import { named } from './address';
import { Membership, Price, here, shop } from './checkout';
import { random, sha256 } from './crypto';
import { InvalidCode, Unpaired, appAddress, inviteLink, type Mac } from './mac';
import { PRICE, opening, readPlan, stillPaid, type Plan } from './plan';
import { toBase64Url, utf8 } from './tunnel';
import { SIGNED, enter, keep, start } from './store';
import { useTheme } from './theme';

export const START = process.env.EXPO_PUBLIC_COCONUTS_START === '1';
// The accounts that a person can sign in with at the server. The phone app signs in in the browser of the phone,
// and the end of the sign-in opens the app again with a link that pairs it.
const ACCOUNTS = { github: 'GitHub', google: 'Google' } as const;
const LOGOS = { github: require('../assets/github.png'), google: require('../assets/google.png') };
type Account = keyof typeof ACCOUNTS;
export const SIGNIN: Account[] = !appAddress ? []
  : (process.env.EXPO_PUBLIC_COCONUTS_SIGNIN ?? '').split(',').filter((name: string): name is Account => name in ACCOUNTS);
export const HOSTED = START || SIGNIN.length > 0;
// The zone in which each company has its address, `<name>.<zone>`.
const ZONE = process.env.EXPO_PUBLIC_COCONUTS_ADDRESSES ?? '';
// The company to sign in to: its address opens the app at `/#company/<name>`, or the person gave it (`Address`).
let asked = (() => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return '';
  const name = /^#company\/([a-z0-9-]+)$/.exec(location.hash)?.[1] ?? '';
  if (name) history.replaceState(history.state, '', '/');
  return named(name) ? name : '';
})();
// The server ends a sign-in at `/#signed/<which one>`, and `Ending` then asks it for the pairing.
// An address holds no code: whatever else is there signs in nobody. It leaves the address at once.
let signed = (() => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return '';
  const { hash } = location;
  if (hash.startsWith('#signed/')) history.replaceState(history.state, '', '/');
  return /^#signed\/(github|google|demo)$/.exec(hash)?.[1] ?? '';
})();
export const takeSigned = () => { const which = signed; signed = ''; return which; };
// A sign-in that nobody finishes: the browser forgets it now, and not after its 5 minutes.
export const dropSigned = (account: string) => void fetch(`${appAddress}/signin/${account}/pair`, { method: 'DELETE' }).catch(() => undefined);
export const PEOPLE = 'People';
export const INVITE = 'Invite People';
export const DEVICE = 'Add Another Device';

const web = Platform.OS === 'web';

export const hostedFailure = (error: unknown): string =>
  error instanceof TypeError || (error as Error | null)?.name === 'AbortError' ? 'Coconuts is not reachable.'
    : error instanceof Error ? error.message : String(error);

// A server of one domain refuses a personal Google account, so its app does not offer one.
const WORK = `${SIGNIN.includes('github') ? 'GitHub or ' : ''}your work Google account`;
const FINDS = process.env.EXPO_PUBLIC_COCONUTS_PERSONAL === '1'
  ? `For your team’s widgets, use ${WORK}. A personal Google account opens a separate company, only for you.`
  : 'See the widgets of your company. Coconuts finds it from your GitHub organization or Google Workspace.';

// The one sign-in: on the first screen, and on the page that connects an agent. The account finds the company.
export function SignIn({ title = 'Sign in', line = FINDS, onOther }: { title?: string; line?: string; onOther: () => void }) {
  const t = useTheme();
  const [going, go] = useState<Account>();
  const [company, setCompany] = useState(asked);
  useEffect(() => {
    if (!web) return;
    const back = () => go(undefined); // The browser can keep this page as it was when the person comes back to it.
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);
  const enter = (account: Account) => {
    asked = ''; // The app can stay open, and the next person can have another company.
    const address = `${appAddress}/signin/${account}?${company ? `company=${company}&` : ''}`;
    if (web) {
      go(account);
      location.assign(address);
    } else {
      // The app keeps a secret and sends its hash. The link at the end pairs only with the secret (lib/mac pairDevice).
      const secret = toBase64Url(random(32));
      void keep(SIGNED, secret).then(() => Linking.openURL(`${address}app=${toBase64Url(sha256(utf8(secret)))}`));
    }
  };
  return (
    <View testID="sign-in" style={{ gap: 16 }}>
      <Title>{company ? `Sign in to ${company}` : title}</Title>
      <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>{company ? `${company}.${ZONE}` : line}</Text>
      {SIGNIN.map((account, index) => <Button key={account} text={going === account ? 'Opening…' : `Continue with ${ACCOUNTS[account]}`} secondary={index > 0}
        logo={<Image source={LOGOS[account]} style={{ width: 20, height: 20, ...(account === 'github' && { tintColor: index > 0 ? t.ink : t.onMine }) }} />}
        disabled={going !== undefined} onPress={() => enter(account)} />)}
      {company ? <Quiet testID="sign-in-any" text="Another Company" disabled={going !== undefined} onPress={() => { asked = ''; setCompany(''); }} />
        : <Quiet testID="sign-in-others" text="Other Ways to Sign In" disabled={going !== undefined} onPress={onOther} />}
      <Price />
    </View>
  );
}

// The last step of a sign-in on the web, in place of the first screen and of the page that connects an agent. A failure on the
// way leaves the sign-in good for 5 minutes, so the same step can run again. `onOver`: it is over, or the person starts over.
export const ENDED = { title: 'Sign in again', line: 'The last sign-in didn’t finish.' };
export function Ending({ account, device, onMac, onOver }: { account: string; device: string; onMac: (mac: Mac) => void; onOver: (failed: boolean) => void }) {
  const t = useTheme();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const begun = useRef(false);
  const go = async () => {
    setBusy(true);
    try {
      onMac(await enter(account, device));
    } catch (e) {
      if (e instanceof InvalidCode) return onOver(true);
      setError(hostedFailure(e));
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!begun.current) void go();
    begun.current = true;
  }, []);
  return (
    <Sheet>
      <View testID="ending" style={{ gap: 16 }}>
        <Title>{error ? 'Sign-in didn’t finish' : 'Signing in…'}</Title>
        {error !== '' && <>
          <Text accessibilityRole="alert" style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>{error}</Text>
          <Button text={busy ? 'Signing in…' : 'Try Again'} disabled={busy} onPress={go} />
          <Quiet text="Start Over" disabled={busy} onPress={() => { dropSigned(account); onOver(false); }} />
        </>}
      </View>
    </Sheet>
  );
}

// The address of a company, for a person who has one or starts one. `onGo` opens the sign-in, which then asks for this company.
export function Address({ onGo }: { onGo: () => void }) {
  const t = useTheme();
  const [company, setCompany] = useState('');
  const name = company.trim().toLowerCase(), ready = named(name);
  const go = () => { if (ready) { asked = name; onGo(); } };
  if (!ZONE || !SIGNIN.length) return null;
  return (
    <View style={{ gap: 16 }}>
      <Title second>Know your company’s address?</Title>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.faint, borderRadius: 16, paddingRight: 16 }}>
        <TextInput testID="sign-in-company" accessibilityLabel={`Name of your company in its address, before .${ZONE}`} placeholder="your-company" placeholderTextColor={t.soft}
          value={company} onChangeText={setCompany} clearButtonMode="while-editing" maxLength={39} autoCapitalize="none" autoCorrect={false} returnKeyType="go"
          onSubmitEditing={go} style={{ flex: 1, minWidth: 0, color: t.ink, padding: 16, fontSize: 17 }} />
        <Text numberOfLines={1} style={{ color: t.soft, fontSize: 17, flexShrink: 0 }}>.{ZONE}</Text>
      </View>
      <Button text="Continue" onPress={go} disabled={!ready} />
    </View>
  );
}

export function Start({ device, onMac }: { device: string; onMac: (mac: Mac) => void }) {
  const t = useTheme();
  const [company, setCompany] = useState('');
  const [member, setMember] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const second = useRef<React.ComponentRef<typeof TextInput>>(null);
  const ready = company.trim() !== '' && member.trim() !== '';
  const go = async () => {
    if (busy) return;
    if (!ready) return void (company.trim() !== '' && second.current?.focus());
    setBusy(true);
    setError('');
    try {
      onMac(await start(company.trim(), member.trim(), device));
    } catch (e) {
      setError(hostedFailure(e));
      setBusy(false);
    }
  };
  const field = { backgroundColor: t.faint, color: t.ink, borderRadius: 16, padding: 16, fontSize: 17 };
  return (
    <View style={{ gap: 16 }}>
      <Title second={SIGNIN.length > 0}>Start your company</Title>
      <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>Then connect Claude or ChatGPT as its agent.</Text>
      <TextInput testID="start-company" accessibilityLabel="Company name" placeholder="Company name" placeholderTextColor={t.soft}
        value={company} onChangeText={setCompany} clearButtonMode="while-editing" maxLength={80} autoFocus={!mobile && !SIGNIN.length} autoCapitalize="words" autoCorrect={false}
        autoComplete="organization" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => second.current?.focus()} style={field} />
      <TextInput ref={second} testID="start-member" accessibilityLabel="Your name" placeholder="Your name" placeholderTextColor={t.soft}
        value={member} onChangeText={setMember} clearButtonMode="while-editing" maxLength={80} autoCapitalize="words" autoCorrect={false}
        autoComplete="name" returnKeyType="go" blurOnSubmit={false} onSubmitEditing={go} style={field} />
      <Button text={busy ? 'Starting…' : 'Start'} onPress={go} disabled={busy || !ready} />
      {error !== '' && <Text testID="start-error" accessibilityRole="alert" style={{ color: t.bad, fontSize: 15, lineHeight: 20 }}>{error}</Text>}
    </View>
  );
}

interface Person { id: string; name: string; me: boolean; lead: boolean; devices: number }
interface Listed { join?: { url: string; by: string; ask_for_seat?: string }; personal?: boolean; lead: boolean; last: boolean; people: Person[] }
interface Made { phone: string; link: string; expires: number }

// A QR code and a link that work once, for another device of mine.
function Pass({ url, expires, line, send }: { url: string; expires: number; line: string; send: string }) {
  const t = useTheme();
  const [failed, fail] = useState(false);
  const shares = !web || (mobile && typeof navigator.share === 'function');
  const share = () => Share.share({ message: url }).catch((e) => { if ((e as Error).name !== 'AbortError') fail(true); });
  return (
    <View style={{ gap: 12 }}>
      <PhoneCode url={url} />
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{line}</Text>
      {shares && <Button text={send} onPress={share} />}
      <Copy what="link" value={url} expires={expires} secondary={shares} />
      {failed && <Text style={{ color: t.bad }}>This device could not share the link.</Text>}
      <Text style={{ color: t.soft, fontSize: 13 }}>One use · Expires {deadline(expires)}</Text>
    </View>
  );
}

// The people of the organization need no invite: they get the address and sign in. `ask`: who can add a seat, while none is
// free. It is empty for that person. The address is not the next step then, so its button is quiet.
function Join({ url, by, ask, company }: { url: string; by: string; ask?: string; company: string }) {
  const t = useTheme(), full = ask !== undefined;
  const [failed, fail] = useState(false);
  const shares = !web || (mobile && typeof navigator.share === 'function');
  const share = () => Share.share({ message: url }).catch((e) => { if ((e as Error).name !== 'AbortError') fail(true); });
  return (
    <View testID="join-address" style={{ gap: 8 }}>
      <Text testID="join-line" style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{`Anyone in ${company} on ${by} can join${full
        ? ` once they have a seat.${ask && ` Ask ${ask} to add one.`}` : '. Send them this address and they sign in.'}`}</Text>
      {shares && <Button text="Invite Someone" onPress={share} secondary={full} />}
      <Copy what="link" value={url} secondary={shares || full} />
      {failed && <Text style={{ color: t.bad }}>This device could not share the link.</Text>}
    </View>
  );
}

type Panel = { mac: Mac; disconnect: () => void; loading: React.ReactNode };

export function Device({ mac, disconnect, loading }: Panel) {
  const t = useTheme();
  const [made, show] = useState<Made>();
  const [error, fail] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let closed = false;
    show(undefined);
    fail('');
    mac.send<Made>('POST', '/v1/device/invite', { phone: true }).then((value) => { if (!closed) show(value); }).catch((e) => {
      if (closed) return;
      if (e instanceof Unpaired) disconnect();
      else fail(hostedFailure(e));
    });
    return () => { closed = true; };
  }, [mac, attempt, disconnect]);
  if (made) return <View testID="device-invite"><Pass url={inviteLink(made, true)} expires={made.expires}
    send="Send to My Other Device" line="Scan with your other phone, or open the link in another browser." /></View>;
  return error ? <View style={{ gap: 12 }}>
    <Text accessibilityRole="alert" style={{ color: t.bad }}>{error}</Text>
    <Button text="Try Again" onPress={() => retry(attempt + 1)} secondary />
  </View> : <View style={{ alignItems: 'center' }}>{loading}</View>;
}

export function People({ mac, disconnect, loading }: Panel) {
  const t = useTheme();
  const [list, setList] = useState<Listed & { plan?: Plan | null }>();
  const [error, setError] = useState('');
  const [choosing, choose] = useState<number>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let closed = false;
    const first = web ? opening(mac) : undefined; // In a browser the person who pays sees the plan too, when somebody else is the lead.
    mac.get<Listed>('/v1/people').then(async (value) => {
      const plan = await (first ?? (value.lead ? opening(mac, shop) : undefined));
      if (!closed) setList({ ...value, plan: value.lead || plan?.payer ? plan : undefined });
    }).catch((e) => {
      if (closed) return;
      if (e instanceof Unpaired) disconnect(); else setError(hostedFailure(e));
    });
    return () => { closed = true; };
  }, [mac, attempt, disconnect]);

  if (!list) return error ? <View style={{ gap: 12 }}>
    <Text accessibilityRole="alert" style={{ color: t.bad }}>{error}</Text>
    <Button text="Try Again" onPress={() => { setError(''); retry(attempt + 1); }} secondary />
  </View> : <View style={{ alignItems: 'center' }}>{loading}</View>;
  const { join, personal, plan } = list, short = !!plan && plan.people > plan.seats;
  const rows = list.people.map(({ id, name, me }) => ({ id, name, color: t.ink, note: me ? 'You' : '' }));
  rows.splice(rows.findIndex(({ note }) => note) + 1, 0, // Under my own name, so that a long list does not hide them.
    ...(plan?.waits ?? []).map((name, at) => ({ id: `waits-${at}`, name, color: t.soft, note: short ? 'Waiting for a seat' : 'Not in yet' })));
  return (
    <View testID="people" style={{ gap: 16 }}>
      {!choosing && join && <Join url={join.url} by={join.by} ask={!plan ? join.ask_for_seat : plan.full ? '' : undefined} company={mac.name} />}
      {personal && <Text testID="personal" style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>This company is only for you, because you signed in with a personal Google account. For a team, use {WORK}.</Text>}
      {plan !== undefined && <Membership mac={mac} plan={plan} setPlan={(now) => setList((was) => was && { ...was, plan: now })} choosing={choosing} choose={choose} loading={loading} />}
      {!choosing && <View>
        {rows.map(({ id, name, color, note }, index) => (
          <View key={id} testID={`people-${name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12,
            borderTopWidth: index ? 1 : 0, borderTopColor: t.faint, paddingVertical: 12 }}>
            <Text numberOfLines={1} style={{ color, fontSize: 17, fontWeight: '600', flex: 1 }}>{name}</Text>
            <Text style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>{note}</Text>
          </View>
        ))}
      </View>}
    </View>
  );
}

// The way to cancel the membership that this person pays for here. `sheet` opens its page in the app.
type Sheet = (plan: Plan) => void;
const managing = (plan: Plan | null | undefined, mine: boolean | undefined, sheet: Sheet) => mine
  ? async () => web ? plan!.payer ? sheet(plan!) : Linking.openURL(plan!.manage!) : shop!.manage(plan!.mine?.product) : undefined;

// What leaving costs. With no answer, warn of the worst.
export async function leaving(mac: Mac, sheet: Sheet): Promise<{ note: string; paid?: boolean; manage?: () => Promise<unknown> }> {
  const last = await mac.get<Listed>('/v1/people').then((list) => list.last).catch(() => undefined);
  if (last === false) return { note: 'Only this device signs out. If it is your last one, sign in again to come back.' };
  // No second wait for a server that does not answer.
  const plan = last || !PRICE ? await readPlan(mac, shop).catch(() => undefined) : undefined;
  const { note, mine }: ReturnType<typeof stillPaid> = plan === undefined
    ? { note: 'If someone pays for the subscription, it goes on until they cancel it.' } : stillPaid(plan ?? {}, here);
  return { note: [`If this is the last device, ${mac.name} and all its data are erased for good.`, note].filter(Boolean).join(' '), paid: note !== '', manage: managing(plan, mine, sheet) };
}

export const DELETE = 'Delete Account';
export const DELETED = 'Your account is deleted';
export const DELETES = { title: 'Delete your account', line: 'Sign in to see what goes and what stays. Nothing is deleted until you confirm.' };
const count = (n: number) => `${n} ${n === 1 ? 'widget' : 'widgets'}`;
// What goes with the account, and what stays. The server says it, so with no answer nobody deletes anything.
export async function deletion(mac: Mac, sheet: Sheet) {
  const { name, company, widgets, shared, sources = [], plan, demo, revision } = await mac.get<{ name: string; company: boolean; widgets: number; shared: number; sources?: string[]; plan: boolean; demo: boolean; revision: string }>('/v1/account');
  const sold = plan || web ? await readPlan(mac, shop).catch(() => null) : null, { note: still, mine } = stillPaid(sold ?? {}, here);
  const note = demo ? 'All reviewers share this account. This signs out all its devices. The sample data stays.' : [
    company ? `You are the only person in ${name}, so this also deletes the company and all its widgets.`
      : `This deletes your name${widgets ? `, your list, and ${count(widgets)} that you asked for` : ' and your list'}. It also signs out all your devices and agents.`,
    !company && shared > 0 && `${count(shared)} ${shared === 1 ? 'stays' : 'stay'}, without your name, because other people use ${shared === 1 ? 'it' : 'them'}.`,
    !company && sources.length > 0 && `This also ends your access for ${sources.join(', ')}. Widgets that read from ${sources.length === 1 ? 'it' : 'them'} stop until someone connects ${sources.length === 1 ? 'it' : 'them'} again.`,
    plan ? `This does not cancel the subscription. If you pay for it, cancel it ${mine ? 'first' : 'where you bought it'}. Otherwise you keep paying.` : still,
    'You cannot undo this.',
  ].filter(Boolean).join('\n\n');
  return { title: `Delete your account ${company ? 'and' : 'in'} ${name}?`, note, company, revision, paid: plan || still !== '', manage: managing(sold, mine, sheet) };
}
