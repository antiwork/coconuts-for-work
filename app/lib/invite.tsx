import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useState } from 'react';
import { Image, Linking, Platform, Pressable, ScrollView, Share, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { toQR } from 'toqr';
import { appAddress, computerLink, RELAY, Unpaired, inviteOf, pairLink, setupOfLink, type Mac } from './mac';
import { SAVED, pair } from './store';
import { boxOf, fromBase32, hosted } from './tunnel';
import { useTheme } from './theme';

export const CONNECT = 'Connect Claude or ChatGPT';
const web = Platform.OS === 'web';
export const mobile = !web || /iPhone|iPad|Android|Mobile/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// A request to connect an agent or a source, or to delete an account, stays in this tab through a sign-in or a reload, until `settled`. It allows nothing by itself.
const ASKED = 'coconuts.approval';
export const settled = () => { if (web) sessionStorage.removeItem(ASKED); };
const here = () => {
  if (!web) return '';
  if (!/^#((pair|invite|connect|phone|approve|source)\/|delete-account$)/.test(location.hash)) return sessionStorage.getItem(ASKED) ?? '';
  if (/^#((approve|source)\/|delete-account$)/.test(location.hash)) sessionStorage.setItem(ASKED, location.href.replace(/(#source\/[a-f0-9]{64}).*/, '$1')); // The answer of GitHub works once.
  return location.href;
};
const sentence = (url: string) => `Set up Coconuts for me: ${url}`;
const copyText = (text: string, expires?: number) =>
  Clipboard.setStringAsync(text, expires ? { ios: { expiresAt: new Date(expires * 1000) } } : {}).catch(() => false);

export function useInvite() {
  const [url, set] = useState(here);
  useEffect(() => {
    if (!web) {
      const read = (url: string | null | undefined) => { if (url?.startsWith('coconut://approve/')) set(url); };
      Linking.getInitialURL().then(read).catch(() => undefined);
      const listener = Linking.addEventListener('url', ({ url }) => read(url));
      return () => listener.remove();
    }
    const read = () => {
      const link = here();
      if (!link) return;
      set(link);
      history.replaceState(history.state, '', '/');
    };
    read();
    const out = ({ key, newValue }: StorageEvent) => {
      if (key !== SAVED || newValue !== null || !sessionStorage.getItem(ASKED)) return;
      settled(); // A sign-out in another tab ends the request here too.
      set('');
    };
    window.addEventListener('hashchange', read);
    window.addEventListener('storage', out);
    return () => { window.removeEventListener('hashchange', read); window.removeEventListener('storage', out); };
  }, []);
  const approval = url.split(web ? '#approve/' : 'coconut://approve/')[1];
  return { url, approval, source: /#source\/([a-f0-9]{64})(?:\/([^/]*)\/([^/]*))?$/.exec(url)?.slice(1), deletes: url.endsWith('#delete-account'), close: () => { settled(); set(''); } };
}

export function Brand() {
  const t = useTheme();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
    <Image source={require('../assets/icon.png')} style={{ width: 40, height: 40, borderRadius: 10 }} />
    <Text style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600' }}>Coconuts for Work</Text>
  </View>;
}

// The page of a link that asks the person something.
export function Sheet({ children }: { children: React.ReactNode }) {
  const t = useTheme(), insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  return <ScrollView style={{ backgroundColor: t.ground }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1,
    padding: 16, paddingTop: insets.top + Math.max(16, Math.round(height * 0.12)), paddingBottom: insets.bottom + 24 }}>
    <View style={{ width: '100%', maxWidth: 400, alignSelf: 'center', gap: 32 }}>
      <Brand />
      {children}
    </View>
  </ScrollView>;
}

// The title of a screen, or of a part of it. It stands nearer to its own text than the parts of a page to each other.
export function Title({ second, children }: { second?: boolean; children: React.ReactNode }) {
  const t = useTheme();
  return <Text accessibilityRole="header" style={{ color: t.ink, marginBottom: -8, ...(second ? { fontSize: 20, lineHeight: 24, fontWeight: '600' } : { fontSize: 28, lineHeight: 32, letterSpacing: -0.7, fontWeight: '700' }) }}>{children}</Text>;
}

export function Button({ text, onPress, secondary, disabled, bad, logo }: { text: string; onPress: () => void; secondary?: boolean; disabled?: boolean; bad?: boolean; logo?: React.ReactNode }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => ({
      borderRadius: 26, minHeight: 52, padding: 12, flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'center',
      backgroundColor: secondary ? t.faint : t.mine, opacity: pressed || disabled ? 0.65 : 1,
    })}>
      {logo}
      <Text style={{ color: bad ? t.bad : secondary ? t.ink : t.onMine, flexShrink: 1, fontWeight: '600', fontSize: 17, textAlign: 'center' }}>{text}</Text>
    </Pressable>
  );
}

// A quiet choice under the buttons, on the same center line as their words. Its target is 44 px high.
export function Quiet({ text, onPress, disabled, testID }: { text: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  const t = useTheme();
  return <Pressable testID={testID} accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => ({
    alignSelf: 'center', minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', marginVertical: -4, opacity: pressed ? 0.65 : 1 })}>
    <Text style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600', textAlign: 'center' }}>{text}</Text>
  </Pressable>;
}

export const deadline = (expires: number) => new Date(expires * 1000).toLocaleString(undefined,
  { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function useExpired(expires?: number) {
  const [expired, set] = useState(() => expires !== undefined && Date.now() >= expires * 1000);
  useEffect(() => {
    if (expires === undefined) return;
    set(Date.now() >= expires * 1000);
    const timer = setTimeout(() => set(true), Math.max(0, expires * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  return expired;
}

function terminal(hash: string, link: string, code: string) {
  const file = code ? 'install' : 'mcp.cjs';
  const run = code ? '/bin/bash install' : `printf %s '${link}' | node mcp.cjs pair`;
  const checked = `(set -eu; umask 077; dir=$(mktemp -d); trap 'rm -f "$dir/${file}" && rmdir "$dir"' EXIT; cd "$dir"; curl -fsS ${location.origin}/${file} -o ${file}; echo '${hash}  ${file}' | shasum -a 256 -c - || exit 1; ${run})`;
  return code ? `(set -e; export PATH="$PATH:$HOME/Library/Coconuts/Contents/Helpers"; command -v coconuts >/dev/null || ${checked}; coconuts member pair ${code})` : checked;
}

// "Copied" goes back to the first label, so that it is clear the button copies again.
function useFlash<T>(): [T | undefined, (value: T | undefined) => void] {
  const [flash, set] = useState<T>();
  useEffect(() => {
    if (flash !== 'Copied' && flash !== 'copied') return;
    const timer = setTimeout(() => set(undefined), 2000);
    return () => clearTimeout(timer);
  }, [flash]);
  return [flash, set];
}

const titled = (words: string) => words.replace(/(^| )[a-z]/g, (letter) => letter.toUpperCase());

export function Copy({ value, what, expires, secondary }: { value: string; what: string; expires?: number; secondary?: boolean }) {
  const t = useTheme();
  const [expanded, expand] = useState(false);
  const [copied, set] = useFlash<string>();
  const copy = async () => {
    const ok = await copyText(value, expires);
    set(ok ? 'Copied' : 'Select the text to copy it.');
    if (!ok) expand(true);
  };
  return <View style={{ gap: 8 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={expanded ? `Collapse ${what}` : `Show full ${what}`}
      style={{ borderColor: t.faint, borderWidth: 1, borderRadius: 16, padding: 15 }} onPress={() => expand(!expanded)}>
      <Text testID={`connect-${what}`} numberOfLines={expanded ? undefined : 2} selectable style={{
        color: t.ink, fontFamily: what.endsWith('command') ? 'monospace' : undefined, fontSize: 13, lineHeight: 16,
        ...(web && { wordBreak: 'break-all' }),
      }}>{value}</Text>
    </Pressable>
    <Button text={copied || `Copy ${titled(what)}`} onPress={copy} secondary={secondary} />
  </View>;
}

export function Send({ url, expires, copy }: { url: string; expires?: number; copy?: boolean }) {
  const t = useTheme();
  const [result, set] = useFlash<'copied' | 'manual' | 'failed'>();
  const message = sentence(url);
  const send = async (clipboard: boolean) => {
    try {
      if (!clipboard && (!web || typeof navigator.share === 'function')) await Share.share({ message });
      else set(await copyText(message, expires) ? 'copied' : 'manual');
    } catch (error) {
      if ((error as Error).name !== 'AbortError') set('failed');
    }
  };
  return <>
    <Button text="Send to My Computer" onPress={() => send(false)} />
    {copy && <Button text={result === 'copied' ? 'Copied' : 'Copy'} onPress={() => send(true)} secondary />}
    {!copy && result === 'copied' && <Text style={{ color: t.soft }}>Copied. Send it privately to your computer.</Text>}
    {result === 'failed' && <Text style={{ color: t.bad }}>This device could not share the link.</Text>}
    {result === 'manual' && <Text selectable style={{ color: t.ink }}>{message}</Text>}
  </>;
}

function Command({ link, expires: given, renew }: { link: string; expires?: number; renew?: () => void }) {
  const t = useTheme();
  const [hash, setHash] = useState('');
  const code = link.split('#pair/')[1];
  const url = code ? pairLink(code) : computerLink(link);
  const [phone, checked] = useState<Response>();
  const expires = given ?? (Number(phone?.headers.get('X-Coconuts-Expires')) || undefined);
  const expired = useExpired(expires);
  useEffect(() => {
    if (code && url === link) {
      const { id } = boxOf(fromBase32(code)!, '');
      fetch(RELAY + '/v1/rendezvous/' + id + '/message', { method: 'HEAD' }).then(checked).catch(() => undefined);
    }
    if (!mobile) fetch(code ? '/install.sha256' : '/mcp.cjs.sha256', { cache: 'no-store' }).then(async (r) => {
      const value = (await r.text()).trim();
      setHash(r.ok && /^[a-f0-9]{64}$/.test(value) ? value : 'error');
    }).catch(() => setHash('error'));
  }, [code]);
  if (code !== undefined && url !== link) return <Text style={{ color: t.bad }}>Invalid pairing link. Copy the current message from Coconuts.</Text>;
  if (!url) return <Text style={{ color: t.bad }}>Check the company’s app address.</Text>;
  if (phone?.status === 409) return <Text style={{ color: t.ink }}>Setup is waiting. Open Coconuts on your phone to finish pairing.</Text>;
  if (code && (expired || phone?.status === 404)) return <Text style={{ color: t.bad }}>This code expired or was used. Open Coconuts on your phone and check whether it paired.</Text>;
  if (expired) return renew ? <Button text="Get a New Link" onPress={renew} /> :
    <Text style={{ color: t.bad }}>This link expired. Get a new one from the app.</Text>;
  const soft = { color: t.soft, fontSize: 15, lineHeight: 20 };
  return <View style={{ gap: 12 }}>
    <Text style={soft}>{code ? 'Paste this message into a coding agent on your Mac.' :
      mobile ? 'Send a private link, then paste the message into Claude Code or Codex on your computer.' : 'Paste this sentence into Claude Code or Codex.'}</Text>
    {mobile ? <Send url={url} expires={expires} /> : <>
      <Copy what="sentence" value={sentence(url)} expires={expires} />
      <Text style={soft}>{code ? 'Or run this in Terminal. It installs Coconuts if needed, then pairs your phone.' : 'Or run this in Terminal with Node.js 22 or newer.'}</Text>
      {hash === 'error' ? <Text style={{ color: t.bad }}>Couldn’t check the download. Try again.</Text> :
        hash && <Copy what="command" value={terminal(hash, url, code)} expires={expires} secondary />}
    </>}
    <Text style={{ ...soft, fontSize: 13, lineHeight: 16 }}>Setup verifies the download’s SHA-256 first.</Text>
    <Text style={{ color: t.soft, fontSize: 13, lineHeight: 16 }}>
      {code && 'Open Coconuts on your phone to finish pairing.\n'}
      {expires ? 'One use · Expires ' + deadline(expires) : phone?.ok || phone?.status === 405 || phone?.status === 501
        ? 'Older relay · One use within 10 minutes of creation.' : 'One use within 24 hours, or 10 minutes on older relays.'}
    </Text>
  </View>;
}

// A company with no Mac: the agent connects to the address of the app. Nothing to download.
export function Connector() {
  const t = useTheme();
  const soft = { color: t.soft, fontSize: 15, lineHeight: 20 };
  if (!appAddress) return <Text style={{ color: t.bad }}>Check the company’s app address.</Text>;
  const address = appAddress + '/mcp';
  return <View testID="connector" style={{ gap: 12 }}>
    <Text style={soft}>In Claude, open Connectors, Add, Add custom connector.</Text>
    <Text style={soft}>In ChatGPT on the web, open Plugins, Add, Add custom MCP server. Not every plan has this, and a workspace admin may need to do it.</Text>
    <Text style={soft}>Paste this address there.</Text>
    <Copy what="address" value={address} />
    <Text style={soft}>Or run one command on your computer.</Text>
    <Copy what="Claude Code command" value={`claude mcp add --transport http coconuts ${address}`} secondary />
    <Copy what="Codex command" value={`codex mcp add coconuts --url ${address}`} secondary />
    <Text style={{ ...soft, fontSize: 13, lineHeight: 16 }}>Coconuts asks you to approve the agent.</Text>
  </View>;
}

export function Connect({ mac, disconnect, loading }: { mac: Mac; disconnect: () => void; loading: React.ReactNode }) {
  const t = useTheme();
  const [device, show] = useState<{ link: string; expires: number }>();
  const [error, fail] = useState('');
  const [attempt, retry] = useState(0);
  const renew = () => retry(attempt + 1);
  useEffect(() => {
    let closed = false;
    show(undefined);
    fail('');
    mac.send<{ link: string; expires: number }>('POST', '/v1/device/invite', {}).then((value) => {
      if (!closed) show(value);
    }).catch((e) => {
      if (closed) return;
      if (e instanceof Unpaired) disconnect();
      else fail(e instanceof Error ? e.message : 'The Mac is not reachable.');
    });
    return () => { closed = true; };
  }, [mac, attempt, disconnect]);
  return <View style={{ gap: 16 }}>
    {device ? <Command {...device} renew={renew} /> : error ? <>
      <Text style={{ color: t.bad }}>{error}</Text>
      <Button text="Try Again" onPress={renew} secondary />
    </> : <View style={{ alignItems: 'center' }}>{loading}</View>}
    {!!appAddress && <View style={{ gap: 12, borderTopWidth: 1, borderTopColor: t.faint, paddingTop: 16 }}>
      <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 17, fontWeight: '600' }}>Claude app or ChatGPT on the web</Text>
      <Text style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>In Claude, add a custom connector with this address, OAuth and automatic registration. In ChatGPT, add a custom MCP server with it.</Text>
      <Copy what="address" value={appAddress + '/mcp'} secondary />
    </View>}
  </View>;
}

export function PhoneCode({ url }: { url: string }) {
  const data = toQR(url);
  const n = Math.sqrt(data.length);
  const path = Array.from(data, (on, i) => on ? `M${i % n + 4} ${Math.floor(i / n) + 4}h1v1h-1z` : '').join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${path}"/></svg>`;
  return <Image testID="phone-qr" accessibilityLabel="Scan with your phone" source={{ uri: `data:image/svg+xml,${encodeURIComponent(svg)}` }}
    style={{ width: 204, height: 204, alignSelf: 'center' }} />;
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 310, backgroundColor: t.card, borderRadius: 24, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: t.ground }}>
          <Text style={{ color: t.ink, fontWeight: '600', fontSize: 17 }}>{number}</Text>
        </View>
        <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600', flex: 1 }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

export function Invite({ url, mac, onMac, onClose }: { url: string; mac: Mac | null; onMac: (mac: Mac) => void; onClose: () => void }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invite = inviteOf(url);
  const expired = useExpired(invite?.setup.expires ?? 0);
  const android = /Android/.test(navigator.userAgent);
  const store = android ? process.env.EXPO_PUBLIC_COCONUTS_ANDROID : process.env.EXPO_PUBLIC_COCONUTS_IPHONE;
  const link = invite?.link || `coconut://pair/${url.split('#connect/')[1]}`;
  const setup = computerLink(link) === url ? setupOfLink(link) : null;
  const noMac = hosted((invite?.setup ?? setup)?.macKey ?? '');
  useEffect(() => {
    if (mobile && invite && !expired && !invite.link && !mac) location.assign(invite.phone);
  }, [url]);
  const join = async () => {
    if (!invite || busy) return;
    setBusy(true);
    try {
      onMac(await pair(invite.setup, 'Coconuts on the web'));
    } catch (error) {
      setError(error instanceof Error && !(noMac && error instanceof TypeError) ? error.message : noMac ? 'Coconuts is not reachable.' : 'The Mac is not reachable.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView style={{ backgroundColor: t.ground }} contentContainerStyle={{ flexGrow: 1, padding: 16, paddingTop: '12%' }}>
      <View style={{ width: '100%', maxWidth: invite?.link ? 800 : 438, alignSelf: 'center', gap: 32 }}>
        <Brand />
        {url.includes('#pair/') ? <View style={{ gap: 16 }}>
          <Title>Pair your phone</Title>
          <Command key={url} link={url} />
        </View> : invite || setup ? <>
          {invite?.link && <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>{noMac ? 'The invite works once, for 24 hours.' : 'Each step works once for 24 hours.'}</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
            {invite && <Step number={1} title="Get the app">
              {mac ? <>
                <Text style={{ color: t.soft }}>This browser is paired.</Text>
                <Button text="Open My Widgets" onPress={onClose} />
              </> : expired ? (
                <Text style={{ color: t.bad }}>This invite expired. Ask for a new one.</Text>
              ) : <>
                {mobile ? <>
                  <Button text="Open in Coconuts" onPress={() => location.assign(invite.phone)} />
                  {store ? <Button text={android ? 'Get for Android' : 'Get for iPhone'} onPress={() => Linking.openURL(store)} secondary /> :
                    <Text style={{ color: t.soft }}>Ask your company for the phone app or use this browser.</Text>}
                </> : <>
                  <Text style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>Scan with your phone to open or get Coconuts. Or use this browser.</Text>
                  <View style={{ flexGrow: 1, justifyContent: 'center' }}><PhoneCode url={`${location.origin}/setup#phone/${invite.phone.split('/').pop()}`} /></View>
                </>}
                <Button text={busy ? 'Pairing…' : 'Pair This Browser'} onPress={join} disabled={busy} secondary />
                {error !== '' && <Text style={{ color: t.bad }}>{error}</Text>}
              </>}
            </Step>}
            {(invite?.link || setup) && <Step number={2} title={noMac ? CONNECT : 'Connect Claude Code or Codex'}>
              {noMac ? <Connector /> : <Command link={link} expires={invite?.expires ?? setup!.expires} />}
            </Step>}
          </View>
          <Text style={{ color: t.soft, fontSize: 17, lineHeight: 24 }}>Widgets you make show up on your phone by themselves.</Text>
        </> : <>
          <Text style={{ color: t.ink, textAlign: 'center' }}>This invite is invalid. Ask for a new one.</Text>
          <Button text="Open Coconuts" onPress={onClose} />
        </>}
      </View>
    </ScrollView>
  );
}
