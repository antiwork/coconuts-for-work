import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OTHER, Quiet, SIGNIN, SignIn, takeSigned } from './hosted';
import { Brand, Button, Copy, mobile, PhoneCode, settled } from './invite';
import { appAddress, InvalidCode, setupOfLink, Unpaired, type Mac } from './mac';
import { disconnectPhone } from './notify';
import { pair as pairWith } from './store';
import { useTheme } from './theme';

interface Prompt { name: string; host: string; match: string; until: number; phone?: string }
interface Result { done?: boolean; redirect?: string; waiting?: boolean }
interface Identity { member_name: string; name: string }

const web = Platform.OS === 'web';
const expired = 'This request expired.';
class Unfinished extends Error {}

async function send<T>(request: string, action: string, data = {}): Promise<T> {
  if (!appAddress || !/^[\w-]{43}(?:\.[\w-]{43})?$/.test(request)) throw new Error(expired);
  const response = await fetch(`${appAddress}/oauth/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ request, ...data }),
  });
  if (!response.ok) throw new Error([403, 410].includes(response.status) ? expired : 'Coconuts could not connect. Try again.');
  return response.json();
}

function redirect(result: Result, host: string) {
  const url = new URL(result.redirect!);
  if (!web || url.host !== host || !['http:', 'https:'].includes(url.protocol)) throw new Error(expired);
  settled();
  window.location.replace(url.href);
}

export function Approval({ request, mac, onMac, pair, loading, close }: {
  request: string; mac: Mac | null; onMac: (mac: Mac | null) => void; pair: (first?: React.ReactNode, back?: () => void) => React.ReactNode; loading: React.ReactNode; close: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets(), { height: high } = useWindowDimensions();
  const [prompt, setPrompt] = useState<Prompt>();
  const [member, setMember] = useState<Identity>();
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [answer, setAnswer] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const entering = useRef<string>(undefined);
  entering.current ??= takeSigned();
  const fail = (e: unknown) => {
    if (e instanceof Unfinished) return setError(e.message);
    if (!(e instanceof Error) || e.message !== expired) return setError(mac && !mac.hosted ?
      'Couldn’t connect. Check that the company’s Mac is online. Then try again.' : 'Couldn’t connect. Check your connection. Then try again.');
    settled();
    setError(expired);
  };
  useEffect(() => {
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    setPrompt(undefined);
    setError('');
    (async () => {
      // The sign-in came back here with a link that signs in this browser, once. The person still chooses Allow.
      if (!mac && entering.current) {
        const setup = setupOfLink(entering.current);
        try {
          const made = await pairWith(setup!, 'Coconuts on the web');
          entering.current = '';
          return onMac(made);
        } catch (e) {
          const over = !setup || e instanceof InvalidCode; // If not, the link still works.
          if (over) entering.current = '';
          throw new Unfinished(`The sign-in did not finish. ${setup ? (e as Error).message + ' ' : ''}${over ? 'Sign in' : 'Try'} again.`);
        }
      }
      const info = await send<Prompt>(request, 'prompt');
      const who = await mac?.member().catch(async (e) => {
        if (!(e instanceof Unpaired)) throw e;
        await disconnectPhone(mac); // Another device signed this one out.
        onMac(null);
        return undefined;
      });
      if (stopped) return;
      setMember(who);
      setPrompt(info);
      const wait = async () => {
        if (stopped || acting.current) return;
        if (Date.now() >= info.until) return fail(new Error(expired));
        const result = await send<Result>(request, 'finish');
        if (stopped || acting.current) return;
        if (!result.waiting) return redirect(result, info.host);
        poll();
      };
      const poll = () => {
        timer = setTimeout(() => wait().catch((e) => {
          if (!stopped) e instanceof Error && e.message === expired ? fail(e) : poll();
        }), 1500);
      };
      if (!mac && info.phone) poll();
      else timer = setTimeout(() => fail(new Error(expired)), Math.max(0, info.until - Date.now()));
    })().catch((e) => { if (!stopped) fail(e); });
    return () => { stopped = true; clearTimeout(timer); };
  }, [request, mac, attempt]);

  const decide = async (approve: boolean) => {
    if (!prompt || acting.current || (approve && (!mac || !member))) return;
    acting.current = true;
    setBusy(true);
    try {
      const device = approve ? await mac!.send<{ link: string }>('POST', '/v1/device/invite', {}) : null;
      const result = await send<Result>(request, 'decide', { approve, link: device?.link });
      if (result.done) {
        settled();
        setAnswer(approve);
      } else redirect(result, prompt.host);
    } catch (e) {
      acting.current = false;
      setBusy(false);
      fail(e);
    }
  };

  const detail = { color: t.soft, fontSize: 17, lineHeight: 24 };
  const card = { gap: 16 };
  const title = { color: t.ink, fontSize: 28, lineHeight: 32, fontWeight: '700' as const, letterSpacing: -0.7 };
  const connect = `Connect ${prompt?.name} to Coconuts`;
  const signs = web && SIGNIN.length > 0 && !member;
  const local = !prompt || prompt.name === 'a local app';
  const foreign = prompt && !prompt.phone; // Another device or browser started it, so a stranger can have sent the link.
  const code = prompt && <View style={{ alignItems: 'flex-start', gap: 4 }}>
    {!foreign && <Text style={detail}>Check that both devices show this code.</Text>}
    <Text testID="approval-code" style={{ color: t.ink, fontSize: 28, fontWeight: '600', letterSpacing: 4 }}>{prompt.match}</Text>
  </View>;
  const warning = foreign && <>
    <Text style={detail}>Another device or browser asks for this. Allow only if you started it there and it shows this code.</Text>
    {code}
  </>;
  const phone = prompt && web && (mobile || prompt.phone) && <>
    <Text style={detail}>{mobile ? 'Open Coconuts on this phone, then choose Allow there.' : 'Scan this with a phone that is signed in to Coconuts. Then choose Allow on the phone.'}</Text>
    {mobile ? <Button text="Open Coconuts" onPress={() => Linking.openURL(`coconut://approve/${prompt.phone ?? request}`).catch(fail)} /> :
      <PhoneCode url={`${appAddress}/#approve/${prompt.phone}`} />}
    {!foreign && code}
  </>;
  // In the app, a sign-in that comes back after the request expired still signs in.
  if (pairing && !mac && prompt && (!error || !web)) return <>{pair(signs && phone && <View style={card}>
    <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 20, lineHeight: 24, fontWeight: '600' }}>{mobile ? 'Have the Coconuts app?' : 'Have a phone that is signed in?'}</Text>
    {phone}
  </View>, web ? () => setPairing(false) : undefined)}</>;
  return <ScrollView style={{ backgroundColor: t.ground }} contentContainerStyle={{ flexGrow: 1,
    padding: 16, paddingTop: insets.top + Math.max(16, Math.round(high * 0.12)), paddingBottom: insets.bottom + 24 }}>
    <View style={{ width: '100%', maxWidth: 400, alignSelf: 'center', gap: 32 }}>
      <Brand />
      {answer !== undefined ? <View style={card}>
        <Text accessibilityRole="header" style={title}>{answer ? 'Approved' : 'Declined'}</Text>
        <Text style={detail}>Go back to {prompt?.name} to finish.</Text>
        <Button text="Done" onPress={close} />
      </View> : error === expired ? <View style={card}>
        <Text accessibilityRole="header" style={title}>This request expired</Text>
        <Text accessibilityRole="alert" style={detail}>{!prompt ? 'Go back to the app you want to connect and start again.'
          : local ? 'Run the command again on your computer.' : `Go back to ${prompt.name} and connect again.`} Then choose Allow within 10 minutes.</Text>
        {local && <>
          {!prompt && <Text style={detail}>If you used a command, run it again:</Text>}
          <Copy what="Claude Code command" value="claude mcp login coconuts" />
          <Copy what="Codex command" value="codex mcp login coconuts" secondary />
        </>}
        <Quiet text="Open Coconuts" onPress={close} />
      </View> : error ? <View style={card}>
        <Text accessibilityRole="alert" style={detail}>{error}</Text>
        <Button text="Try Again" onPress={() => retry(attempt + 1)} />
        <Button text="Close" onPress={close} secondary />
      </View> : !prompt ? <View style={{ ...card, alignItems: 'center' }}>{loading}</View> : <>
        {signs && foreign && <View style={card}>
          <Text accessibilityRole="header" style={title}>{connect}</Text>
          {warning}
        </View>}
        {signs && <SignIn title={foreign ? undefined : connect} line="Sign in first. Then choose Allow." />}
        {!signs && <View style={card}>
          <Text accessibilityRole="header" style={title}>{member ? `Let ${prompt.name} make widgets for you in ${member.name}?` : connect}</Text>
          {member ? <>
            {warning || <Text style={detail}>Choose Allow to finish. Only allow a connection that you started.</Text>}
            <Text style={detail}>You are {member.member_name}. The connection can read company widgets and spending, {mac?.hosted ?
              'edit and arrange your widgets, and add and remove your devices.' : 'and edit and arrange your widgets.'}</Text>
            <Text style={detail}>The Coconuts server can read what goes through the connection, and keeps its key encrypted.{!foreign && ` Allow takes you back to ${prompt.host}.`}</Text>
            <Button text={busy ? 'Connecting…' : 'Allow'} onPress={() => decide(true)} disabled={busy} />
            <Button text="Decline" onPress={() => decide(false)} disabled={busy} secondary />
          </> : <>
            {warning}
            {phone || <Text style={detail}>Sign in first. Then choose Allow.</Text>}
            <Button text={web ? 'Use This Browser' : 'Sign In'} onPress={() => setPairing(true)} disabled={busy} secondary={web} />
          </>}
        </View>}
        {!member && <View style={{ gap: 8, marginTop: signs ? -24 : 0 }}>
          {signs && <Quiet testID="sign-in-others" text={OTHER} onPress={() => setPairing(true)} />}
          <Quiet text="Decline" onPress={() => decide(false)} disabled={busy} />
        </View>}
      </>}
    </View>
  </ScrollView>;
}
