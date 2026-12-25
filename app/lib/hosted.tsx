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
// The zone in which each company has its address, `<name>.<zone>`. A person says the name first.
const ZONE = process.env.EXPO_PUBLIC_COCONUTS_ADDRESSES ?? '';
// The address of a company opens the app at `/#company/<name>`.
const asked = (() => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return '';
  const name = /^#company\/([a-z0-9-]+)$/.exec(location.hash)?.[1] ?? '';
  if (name) history.replaceState(history.state, '', '/');
  return named(name) ? name : '';
})();
// The server ends a sign-in at `/#signed/<code>`: a link that pairs this browser, once. It leaves the address at once.
export const signedIn = (() => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return '';
  const code = /^#signed\/([a-z2-7]+)$/.exec(location.hash)?.[1];
  if (code) history.replaceState(history.state, '', '/');
  return code ? `coconut://pair/${code}` : '';
})();
export const PEOPLE = 'People';
export const INVITE = 'Invite people';
export const DEVICE = 'Add another device';
export const LEAVE = 'Remove this device';

const web = Platform.OS === 'web';

export const hostedFailure = (error: unknown): string =>
  error instanceof TypeError || (error as Error | null)?.name === 'AbortError' ? 'Coconuts is not reachable.'
    : error instanceof Error ? error.message : String(error);

export function SignIn() {
  const t = useTheme();
  const [going, go] = useState<Account>();
  const [company, setCompany] = useState(asked);
  const [chosen, choose] = useState(asked !== '');
  const [finding, find] = useState(false); // The person does not know the address, so the account comes first.
  const name = company.trim().toLowerCase(), ready = named(name);
  const enter = (account: Account) => {
    const address = `${appAddress}/signin/${account}?${finding ? 'find=1&' : ZONE ? `company=${name}&` : ''}`;
    if (web) {
      go(account);
      location.assign(address);
    } else {
      // The app keeps a secret and sends its hash. The link at the end pairs only with the secret (lib/mac pairDevice).
      const secret = toBase64Url(random(32));
      void keep(SIGNED, secret).then(() => Linking.openURL(`${address}app=${toBase64Url(sha256(utf8(secret)))}`));
    }
  };
  const title = { color: t.ink, fontSize: 25, letterSpacing: -0.5, fontWeight: '700' } as const, soft = { color: t.soft, fontSize: 16, lineHeight: 22 };
  // A quiet link under the buttons. Its target is 44 px high, and the card keeps its even edge.
  const quiet = ({ pressed }: { pressed: boolean }) => ({ alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, marginVertical: -6, opacity: pressed ? 0.65 : 1 }) as const;
  if (ZONE && !chosen && !finding) return (
    <View testID="sign-in" style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
      <Text accessibilityRole="header" style={title}>Your company’s address</Text>
      <Text style={soft}>Sign in to your company, or take a new address to start one.</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.ground, borderRadius: 16, paddingRight: 14 }}>
        <TextInput testID="sign-in-company" accessibilityLabel={`Name of your company in its address, before .${ZONE}`} placeholder="your-company" placeholderTextColor={t.soft}
          value={company} onChangeText={setCompany} maxLength={39} autoFocus={!mobile} autoCapitalize="none" autoCorrect={false} returnKeyType="go"
          onSubmitEditing={() => { if (ready) choose(true); }} style={{ flex: 1, minWidth: 0, color: t.ink, padding: 14, fontSize: 16 }} />
        <Text numberOfLines={1} style={{ color: t.soft, fontSize: 16, flexShrink: 0 }}>.{ZONE}</Text>
      </View>
      <Button text="Continue" onPress={() => choose(true)} disabled={!ready} />
      <Pressable testID="sign-in-find" accessibilityRole="button" onPress={() => find(true)}
        style={quiet}>
        <Text style={{ color: t.soft, fontSize: 15 }}>Find my company</Text>
      </Pressable>
    </View>
  );
  return (
    <View testID="sign-in" style={{ backgroundColor: t.card, borderRadius: 24, padding: 20, gap: 12 }}>
      <Text accessibilityRole="header" style={title}>{finding ? 'Find your company' : ZONE ? `Sign in to ${name}` : 'Sign in'}</Text>
      <Text style={soft}>{finding ? 'Sign in to see your companies.' : ZONE ? `${name}.${ZONE}` : 'Your company is your GitHub organization or your Google Workspace.'}</Text>
      {SIGNIN.map((account, index) => <Button key={account} text={going === account ? 'Opening…' : `Continue with ${ACCOUNTS[account]}`} secondary={index > 0}
        disabled={going !== undefined} onPress={() => enter(account)} />)}
      {ZONE !== '' && <Pressable testID="sign-in-other" accessibilityRole="button" disabled={going !== undefined} onPress={() => { choose(false); find(false); }}
        style={quiet}>
        <Text style={{ color: t.soft, fontSize: 15 }}>{finding ? 'Back' : 'Another company'}</Text>
      </Pressable>}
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
        value={company} onChangeText={setCompany} maxLength={80} autoFocus={!mobile} autoCapitalize="words" autoCorrect={false}
        autoComplete="organization" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => second.current?.focus()} style={field} />
      <TextInput ref={second} testID="start-member" accessibilityLabel="Your name" placeholder="Your name" placeholderTextColor={t.soft}
        value={member} onChangeText={setMember} maxLength={80} autoCapitalize="words" autoCorrect={false}
        autoComplete="name" returnKeyType="go" blurOnSubmit={false} onSubmitEditing={go} style={field} />
      <Button text={busy ? 'Starting…' : 'Start'} onPress={go} disabled={busy || !ready} />
      {error !== '' && <Text testID="start-error" accessibilityRole="alert" style={{ color: t.bad, fontSize: 15, lineHeight: 21 }}>{error}</Text>}
    </View>
  );
}

interface Person { id: string; name: string; account?: boolean; me: boolean; lead: boolean; devices: number }
interface Listed { join?: { url: string; by: string }; lead: boolean; last: boolean; people: Person[]; removed?: { id: string; name: string }[] }
interface Made { phone: string; link: string; expires: number }

// A QR code and a link that work once: for a new person, or for another device of mine.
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
      {shares && <Button text="Invite someone" onPress={share} />}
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
    send="Send to my other device" line="Scan with your other phone, or open the link in another browser." /></View>;
  return error ? <View style={{ gap: 12 }}>
    <Text accessibilityRole="alert" style={{ color: t.bad }}>{error}</Text>
    <Button text="Try again" onPress={() => retry(attempt + 1)} secondary />
  </View> : <View style={{ alignItems: 'center' }}>{loading}</View>;
}

export function People({ mac, disconnect, loading }: Panel) {
  const t = useTheme();
  const [list, setList] = useState<Listed>();
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const field = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [busy, setBusy] = useState(false);
  const [chosen, choose] = useState<{ id: string; confirm?: boolean }>();
  const [pass, setPass] = useState<{ name: string; made: Made }>();
  const [attempt, retry] = useState(0);
  const failed = (e: unknown) => { if (e instanceof Unpaired) disconnect(); else setError(hostedFailure(e)); };
  useEffect(() => {
    let closed = false;
    mac.get<Listed>('/v1/people').then((value) => { if (!closed) setList(value); }).catch((e) => { if (!closed) failed(e); });
    return () => { closed = true; };
  }, [mac, attempt]);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
      choose(undefined);
      retry((n) => n + 1);
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  };
  const invite = (who: string, body: { name: string } | { member: string }) => run(async () => {
    setPass({ name: who, made: await mac.send<Made>('POST', '/v1/device/invite', body) });
    setName('');
  });
  const remove = (person: Person) => run(async () => {
    await mac.send('DELETE', '/v1/people/' + encodeURIComponent(person.id), {});
  });
  const soft = { color: t.soft, fontSize: 15, lineHeight: 21 };

  if (pass) return (
    <View testID="people-invite" style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>Invite for {pass.name}</Text>
      <Pass url={inviteLink(pass.made)} expires={pass.made.expires}
        send="Send invite" line={`${pass.name} scans this or opens the link.`} />
      <Button text="Back to people" onPress={() => setPass(undefined)} secondary />
    </View>
  );
  if (!list) return error ? <View style={{ gap: 12 }}>
    <Text accessibilityRole="alert" style={{ color: t.bad }}>{error}</Text>
    <Button text="Try again" onPress={() => { setError(''); retry(attempt + 1); }} secondary />
  </View> : <View style={{ alignItems: 'center' }}>{loading}</View>;
  const add = () => {
    const who = name.trim();
    choose(undefined);
    if (who) void invite(who, { name: who }); else field.current?.focus();
  };
  const alert = error !== '' && <Text accessibilityRole="alert" style={{ color: t.bad, fontSize: 15, lineHeight: 21 }}>{error}</Text>;
  return (
    <View testID="people" style={{ gap: 14 }}>
      {list.join ? <Join {...list.join} company={mac.name} /> : <View style={{ gap: 8 }}>
        <TextInput ref={field} testID="people-name" accessibilityLabel="Name of a new person" placeholder="Name of a new person" placeholderTextColor={t.soft}
          value={name} onChangeText={setName} maxLength={80} autoCapitalize="words" autoCorrect={false} editable={!busy}
          returnKeyType="go" onSubmitEditing={add}
          style={{ backgroundColor: t.ground, color: t.ink, borderRadius: 16, padding: 14, fontSize: 16 }} />
        <Button text={busy && !chosen ? 'Inviting…' : 'Invite someone'} onPress={add} disabled={busy} />
        {!chosen && alert}
      </View>}
      <View>
        {list.people.map((person, index) => {
          const open = chosen?.id === person.id;
          const can = list.lead && !person.me;
          return (
            <View key={person.id} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: t.faint, paddingVertical: 4, gap: 8 }}>
              <Pressable testID={`people-${person.name}`} disabled={!can} accessibilityRole={can ? 'button' : undefined}
                accessibilityState={can ? { expanded: open } : undefined} onPress={() => choose(open ? undefined : { id: person.id })}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, opacity: pressed ? 0.65 : 1 })}>
                <Text numberOfLines={1} style={{ color: t.ink, fontSize: 16, fontWeight: '600', flex: 1 }}>{person.name}</Text>
                <Text style={soft}>{person.me ? 'You' : person.devices === 0 ? 'Invited' : can && !open ? '···' : ''}</Text>
              </Pressable>
              {open && (chosen?.confirm ? <View style={{ gap: 8, paddingBottom: 10 }}>
                <Text style={soft}>{person.name} loses this company on every device. If they signed in with an account, they stay out until you let them back in.</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}><Button text="Cancel" onPress={() => choose(undefined)} disabled={busy} secondary /></View>
                  <View style={{ flex: 1 }}><Button text={busy ? 'Removing…' : `Remove ${person.name}`} onPress={() => remove(person)} disabled={busy} secondary bad /></View>
                </View>
              </View> : <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 10 }}>
                {!(list.join && person.account) && <View style={{ flex: 1 }}><Button text="New invite" onPress={() => invite(person.name, { member: person.id })} disabled={busy} secondary /></View>}
                <View style={{ flex: 1 }}><Button text="Remove" onPress={() => choose({ id: person.id, confirm: true })} disabled={busy} secondary bad /></View>
              </View>)}
              {open && alert}
            </View>
          );
        })}
      </View>
      {!!list.removed?.length && <View style={{ borderTopWidth: 1, borderTopColor: t.faint, paddingTop: 16 }}>
        <Text style={soft}>You removed these people. They stay out until you let them back in.</Text>
        {list.removed.map((person) => (
          <View key={person.id} testID={`removed-${person.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text numberOfLines={1} style={{ ...soft, flex: 1 }}>{person.name}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Let back in ${person.name}`} disabled={busy}
              onPress={() => invite(person.name, { member: person.id })}
              style={({ pressed }) => ({ paddingVertical: 12, paddingLeft: 12, opacity: pressed || busy ? 0.65 : 1 })}>
              <Text style={{ color: t.ink, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>Let back in</Text>
            </Pressable>
          </View>
        ))}
      </View>}
    </View>
  );
}

// What leaving costs. With no answer, warn of the worst.
export const leaving = (mac: Mac): Promise<string> =>
  mac.get<Listed>('/v1/people').then(({ last }) => last).catch(() => true)
    .then((last) => !last ? `This device leaves ${mac.name}. If it is your last device, you need a new invite to come back.`
      : `If this is the last device, ${mac.name} and all its data are erased for good.`);
