// The screens of a company with no Mac: start one, its people, another device, leaving.
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, Share, Text, TextInput, View } from 'react-native';
import { Button, Copy, PhoneCode, deadline, mobile } from './invite';
import { named } from './address';
import { random, sha256 } from './crypto';
import { Unpaired, appAddress, inviteLink, type Mac } from './mac';
import { toBase64Url, utf8 } from './tunnel';
import { SIGNED, keep, start } from './store';
import { useTheme } from './theme';

export const START = process.env.EXPO_PUBLIC_COCONUTS_START === '1';
// The accounts that a person can sign in with at the server. The phone app signs in in the browser of the phone,
// and the end of the sign-in opens the app again with a link that pairs it.
const ACCOUNTS = { github: 'GitHub', google: 'Google' } as const;
type Account = keyof typeof ACCOUNTS;
export const SIGNIN: Account[] = !appAddress ? []
  : (process.env.EXPO_PUBLIC_COCONUTS_SIGNIN ?? '').split(',').filter((name: string): name is Account => name in ACCOUNTS);
export const HOSTED = START || SIGNIN.length > 0;
// The zone in which each company has its address, `<name>.<zone>`.
const ZONE = process.env.EXPO_PUBLIC_COCONUTS_ADDRESSES ?? '';
// The address of a company opens the app at `/#company/<name>`.
const asked = (() => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return '';
  const name = /^#company\/([a-z0-9-]+)$/.exec(location.hash)?.[1] ?? '';
  if (name) history.replaceState(history.state, '', '/');
  return named(name) ? name : '';
})();
// The server ends a sign-in at `/#signed/<code>`: a link that pairs this browser, once. It leaves the address at once.
let signed = (() => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return '';
  const code = /^#signed\/([a-z2-7]+)$/.exec(location.hash)?.[1];
  if (code) history.replaceState(history.state, '', '/');
  return code ? `coconut://pair/${code}` : '';
})();
export const takeSigned = () => { const link = signed; signed = ''; return link; };
export const OTHER = 'Other Ways to Sign In';
export const PEOPLE = 'People';
export const INVITE = 'Invite People';
export const DEVICE = 'Add Another Device';

const web = Platform.OS === 'web';

export const hostedFailure = (error: unknown): string =>
  error instanceof TypeError || (error as Error | null)?.name === 'AbortError' ? 'Coconuts is not reachable.'
    : error instanceof Error ? error.message : String(error);

// A quiet choice under the buttons. Its target is 44 px high, and the card keeps its even edge.
export function Quiet({ text, onPress, disabled, testID }: { text: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const t = useTheme();
  return <Pressable testID={testID} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => ({
    alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, marginVertical: -6, opacity: pressed ? 0.65 : 1 })}>
    <Text style={{ color: t.soft, fontSize: 15 }}>{text}</Text>
  </Pressable>;
}

// The one sign-in: on the first screen, and on the page that connects an agent. The account finds the company.
export function SignIn({ title = 'Sign in', line = 'See the widgets of your company. Coconuts finds it from your GitHub organization or Google Workspace.' }: { title?: string; line?: string }) {
  const t = useTheme();
  const [going, go] = useState<Account>();
  const [company, setCompany] = useState(asked);
  const [step, show] = useState<'account' | 'address' | 'company'>(asked ? 'company' : 'account');
  const name = company.trim().toLowerCase(), ready = named(name);
  useEffect(() => {
    if (!web) return;
    const back = () => go(undefined); // The browser can keep this page as it was when the person comes back to it.
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);
  const enter = (account: Account) => {
    const address = `${appAddress}/signin/${account}?${step === 'company' ? `company=${name}&` : ''}`;
    if (web) {
      go(account);
      location.assign(address);
    } else {
      // The app keeps a secret and sends its hash. The link at the end pairs only with the secret (lib/mac pairDevice).
      const secret = toBase64Url(random(32));
      void keep(SIGNED, secret).then(() => Linking.openURL(`${address}app=${toBase64Url(sha256(utf8(secret)))}`));
    }
  };
  const [header, detail] = step === 'account' ? [title, line] : step === 'company' ? [`Sign in to ${name}`, `${name}.${ZONE}`]
    : ['Your company’s address', 'Sign in to your company, or take a new address to start one.'];
  return (
    <View testID="sign-in" style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 25, letterSpacing: -0.5, fontWeight: '700' }}>{header}</Text>
      <Text style={{ color: t.soft, fontSize: 16, lineHeight: 22 }}>{detail}</Text>
      {step === 'address' ? <>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.ground, borderRadius: 16, paddingRight: 14 }}>
          <TextInput testID="sign-in-company" accessibilityLabel={`Name of your company in its address, before .${ZONE}`} placeholder="your-company" placeholderTextColor={t.soft}
            value={company} onChangeText={setCompany} clearButtonMode="while-editing" maxLength={39} autoFocus={!mobile} autoCapitalize="none" autoCorrect={false} returnKeyType="go"
            onSubmitEditing={() => { if (ready) show('company'); }} style={{ flex: 1, minWidth: 0, color: t.ink, padding: 14, fontSize: 16 }} />
          <Text numberOfLines={1} style={{ color: t.soft, fontSize: 16, flexShrink: 0 }}>.{ZONE}</Text>
        </View>
        <Button text="Continue" onPress={() => show('company')} disabled={!ready} />
      </> : SIGNIN.map((account, index) => <Button key={account} text={going === account ? 'Opening…' : `Continue with ${ACCOUNTS[account]}`} secondary={index > 0}
        disabled={going !== undefined} onPress={() => enter(account)} />)}
      {ZONE !== '' && <Quiet testID="sign-in-other" disabled={going !== undefined} onPress={() => show(step === 'account' ? 'address' : 'account')}
        text={step === 'account' ? 'Use a Company Address' : step === 'company' ? 'Another Company' : 'Back'} />}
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
  const field = { backgroundColor: t.ground, color: t.ink, borderRadius: 16, padding: 14, fontSize: 16 };
  return (
    <View style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
      <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 25, letterSpacing: -0.5, fontWeight: '700' }}>Start your company</Text>
      <Text style={{ color: t.soft, fontSize: 16, lineHeight: 22 }}>Then connect Claude or Codex as its agent.</Text>
      <TextInput testID="start-company" accessibilityLabel="Company name" placeholder="Company name" placeholderTextColor={t.soft}
        value={company} onChangeText={setCompany} clearButtonMode="while-editing" maxLength={80} autoFocus={!mobile} autoCapitalize="words" autoCorrect={false}
        autoComplete="organization" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => second.current?.focus()} style={field} />
      <TextInput ref={second} testID="start-member" accessibilityLabel="Your name" placeholder="Your name" placeholderTextColor={t.soft}
        value={member} onChangeText={setMember} clearButtonMode="while-editing" maxLength={80} autoCapitalize="words" autoCorrect={false}
        autoComplete="name" returnKeyType="go" blurOnSubmit={false} onSubmitEditing={go} style={field} />
      <Button text={busy ? 'Starting…' : 'Start'} onPress={go} disabled={busy || !ready} />
      {error !== '' && <Text testID="start-error" accessibilityRole="alert" style={{ color: t.bad, fontSize: 15, lineHeight: 21 }}>{error}</Text>}
    </View>
  );
}

interface Person { id: string; name: string; me: boolean; lead: boolean; devices: number }
interface Listed { join?: { url: string; by: string }; last: boolean; people: Person[] }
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
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{line}</Text>
      {shares && <Button text={send} onPress={share} />}
      <Copy what="link" value={url} expires={expires} secondary={shares} />
      {failed && <Text style={{ color: t.bad }}>This device could not share the link.</Text>}
      <Text style={{ color: t.soft, fontSize: 14, textAlign: 'center' }}>One use · Expires {deadline(expires)}</Text>
    </View>
  );
}

// The people of the organization need no invite: they get the address and sign in.
function Join({ url, by, company }: { url: string; by: string; company: string }) {
  const t = useTheme();
  const [failed, fail] = useState(false);
  const shares = !web || (mobile && typeof navigator.share === 'function');
  const share = () => Share.share({ message: url }).catch((e) => { if ((e as Error).name !== 'AbortError') fail(true); });
  return (
    <View testID="join-address" style={{ gap: 8 }}>
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 21 }}>Anyone in {company} on {by} can join. Send them this address and they sign in.</Text>
      {shares && <Button text="Invite Someone" onPress={share} />}
      <Copy what="link" value={url} secondary={shares} />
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
  const [list, setList] = useState<Listed>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let closed = false;
    mac.get<Listed>('/v1/people').then((value) => { if (!closed) setList(value); }).catch((e) => {
      if (closed) return;
      if (e instanceof Unpaired) disconnect(); else setError(hostedFailure(e));
    });
    return () => { closed = true; };
  }, [mac, attempt, disconnect]);

  if (!list) return error ? <View style={{ gap: 12 }}>
    <Text accessibilityRole="alert" style={{ color: t.bad }}>{error}</Text>
    <Button text="Try Again" onPress={() => { setError(''); retry(attempt + 1); }} secondary />
  </View> : <View style={{ alignItems: 'center' }}>{loading}</View>;
  return (
    <View testID="people" style={{ gap: 14 }}>
      {list.join && <Join {...list.join} company={mac.name} />}
      <View>
        {list.people.map((person, index) => (
          <View key={person.id} testID={`people-${person.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10,
            borderTopWidth: index ? 1 : 0, borderTopColor: t.faint, paddingVertical: 14 }}>
            <Text numberOfLines={1} style={{ color: t.ink, fontSize: 16, fontWeight: '600', flex: 1 }}>{person.name}</Text>
            <Text style={{ color: t.soft, fontSize: 15, lineHeight: 21 }}>{person.me ? 'You' : ''}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// What leaving costs. With no answer, warn of the worst.
export const leaving = (mac: Mac): Promise<string> =>
  mac.get<Listed>('/v1/people').then(({ last }) => last).catch(() => true)
    .then((last) => !last ? 'Only this device signs out. If it is your last one, sign in again to come back.'
      : `If this is the last device, ${mac.name} and all its data are erased for good.`);
