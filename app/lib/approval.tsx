import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Brand, Button, mobile, PhoneCode } from './invite';
import { appAddress, type Mac } from './mac';
import { useTheme } from './theme';

interface Prompt { name: string; host: string; match: string; until: number; phone?: string }
interface Result { done?: boolean; redirect?: string; waiting?: boolean }
interface Identity { member_name: string; name: string }

const web = Platform.OS === 'web';
const expired = 'This request expired. Start again in the app you want to connect.';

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
  window.location.replace(url.href);
}

export function Approval({ request, mac, pair, loading, close }: {
  request: string; mac: Mac | null; pair: React.ReactNode; loading: React.ReactNode; close: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [prompt, setPrompt] = useState<Prompt>();
  const [member, setMember] = useState<Identity>();
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const [answer, setAnswer] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const fail = (e: unknown) => setError(e instanceof Error && e.message === expired ? expired :
    (mac ? mac.hosted : process.env.EXPO_PUBLIC_COCONUTS_START === '1') ? 'Couldn’t connect. Check your connection and that this device is paired.' :
    'Couldn’t connect. Check that the company’s Mac is online and this device is paired.');
  useEffect(() => {
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    setPrompt(undefined);
    setError('');
    (async () => {
      const info = await send<Prompt>(request, 'prompt');
      const who = await mac?.member();
      if (stopped) return;
      setMember(who);
      setPrompt(info);
      const wait = async () => {
        if (stopped || acting.current) return;
        if (Date.now() >= info.until) return setError(expired);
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
      else timer = setTimeout(() => setError(expired), Math.max(0, info.until - Date.now()));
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
      if (result.done) setAnswer(approve);
      else redirect(result, prompt.host);
    } catch (e) {
      acting.current = false;
      setBusy(false);
      fail(e);
    }
  };

  if (pairing && !mac) return <>{pair}</>;
  const detail = { color: t.soft, fontSize: 16, lineHeight: 23 };
  const title = { color: t.ink, fontSize: 25, lineHeight: 30, fontWeight: '700' as const, letterSpacing: -0.5 };
  const phone = prompt?.phone ?? request;
  return <ScrollView style={{ backgroundColor: t.ground }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center',
    padding: 16, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }}>
    <View style={{ width: '100%', maxWidth: 446, alignSelf: 'center', gap: 20 }}>
      <Brand />
      <View style={{ padding: 22, gap: 16, backgroundColor: t.card, borderRadius: 24 }}>
        {answer !== undefined ? <>
          <Text accessibilityRole="header" style={title}>{answer ? 'Approved' : 'Declined'}</Text>
          <Text style={detail}>Go back to {prompt?.name} to finish.</Text>
          <Button text="Done" onPress={close} />
        </> : error ? <>
          <Text accessibilityRole="alert" style={detail}>{error}</Text>
          {error !== expired && <Button text="Try again" onPress={() => retry(attempt + 1)} />}
          <Button text="Close" onPress={close} secondary />
        </> : !prompt ? <View style={{ alignItems: 'center' }}>{loading}</View> : <>
          <Text accessibilityRole="header" style={title}>{member ?
            `Let ${prompt.name} make widgets for you in ${member.name}?` : `Connect ${prompt.name} to Coconuts`}</Text>
          {member ? <>
            <Text style={detail}>You’re connecting as {member.member_name}. {prompt.name} can read company widgets and spending, {mac?.hosted ?
              'edit and arrange your widgets, and add and remove your devices. If you manage people here, it can also invite and remove people and their devices.' :
              'and edit and arrange your widgets.'}</Text>
            <Text style={detail}>The hosted connector can read tool calls and replies. It saves an encrypted device pairing.</Text>
            <Text style={detail}>Only approve a connection you started. Sign-in returns to {prompt.host}.</Text>
          </> : <>
            <Text style={detail}>{web && !mobile && prompt.phone ? 'Scan with your paired phone to approve in Coconuts.' : 'Approve this request in Coconuts on a paired device.'}</Text>
            {web && mobile ? <Button text="Open in Coconuts" onPress={() => Linking.openURL(`coconut://approve/${phone}`).catch(fail)} /> :
              web && prompt.phone ? <PhoneCode url={`${appAddress}/#approve/${phone}`} /> : null}
          </>}
          {(!member || !prompt.phone) && <View style={{ alignItems: 'center', gap: 6 }}>
            <Text style={{ ...detail, textAlign: 'center' }}>Check the code on both devices.</Text>
            <Text testID="approval-code" style={{ color: t.ink, fontSize: 25, fontWeight: '600', letterSpacing: 4 }}>{prompt.match}</Text>
          </View>}
          {member ? <Button text={busy ? 'Connecting…' : 'Allow'} onPress={() => decide(true)} disabled={busy} /> :
            <Button text={web ? 'Pair this browser' : 'Pair this device'} onPress={() => setPairing(true)} disabled={busy} secondary />}
          <Button text="Decline" onPress={() => decide(false)} disabled={busy} secondary />
        </>}
      </View>
    </View>
  </ScrollView>;
}
