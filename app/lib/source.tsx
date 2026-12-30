import React, { useEffect, useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';
import { hostedFailure } from './hosted';
import { Button, Quiet, settled, Sheet, Title } from './invite';
import { Unpaired, type Mac } from './mac';
import { disconnectPhone } from './notify';
import { useTheme } from './theme';

// `by`: the person whose agent asked, when that is another one. `replaces`: the person whose access goes. `allow`: GitHub asks
// the person, so there is no token. `sign`: any other service asks them. `open`: the page of GitHub that comes next. `choices`: accounts of GitHub to choose from.
interface Told { name: string; url: string; company: string; by?: string; replaces?: string; wrong?: string; connected?: boolean;
  allow?: boolean; sign?: boolean; open?: string; waiting?: boolean; choices?: { id: number; name: string }[]; other?: string; repositories?: number }
interface Answer { token?: string; go?: true; code?: string; iss?: string; installation?: number; waiting?: true; refused?: true }

export const SOURCE = { title: 'Sign in to connect a source', line: 'Next, you see what Coconuts can read. Nothing is connected until you confirm.' };
// For a server with no GitHub App. GitHub fills in this page, so the person only chooses the repositories.
const GITHUB = 'https://github.com/settings/personal-access-tokens/new?name=Coconuts&description=Reads+issues+and+pull+requests+for+widgets&issues=read&pull_requests=read';

// Where a person connects a source (`connect_source` of docs/mcp.md). An agent chose the name and the address, so the page
// says who asked and who sees what the source gives. `link`: the secret of the link, and what the service said on the way back.
export function Source({ link: [secret, chosen, code], mac, onMac, loading, close }: { link: string[]; mac: Mac; onMac: (mac: null) => void; loading: React.ReactNode; close: () => void }) {
  const t = useTheme();
  const [told, tell] = useState<Told>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, end] = useState(false); // The company refused the link, so another try changes nothing.
  const ask = async (more: Answer = {}) => {
    setBusy(true);
    setError('');
    try {
      const answer = await mac.send<Told>('POST', '/v1/source', { secret, ...more });
      if (answer.open) return location.assign(answer.open); // The service sends the person back to this link.
      if (answer.connected) {
        settled();
        setToken('');
      }
      tell(answer);
    } catch (e) {
      if (e instanceof Unpaired) {
        await disconnectPhone(mac);
        return onMac(null); // The link stays, and the person signs in again.
      }
      end([403, 404, 409].includes((e as { status?: number }).status!));
      setError(hostedFailure(e));
    }
    setBusy(false);
  };
  useEffect(() => { void ask({ ...(code && { code: decodeURIComponent(code) }), ...(chosen === 'request' ? { waiting: true } : chosen === 'refused' ? { refused: true } : /^\d/.test(chosen ?? '') ? { installation: Number(chosen) } : chosen && { iss: decodeURIComponent(chosen) }) }); }, [secret, mac]);

  // The Back button of a browser can show this page as it was, with the service still opening. It can have no answer to show yet.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => { if (event.persisted) told ? setBusy(false) : void ask(); };
    addEventListener('pageshow', back);
    return () => removeEventListener('pageshow', back);
  }, [told, secret, mac]);

  const detail = { color: t.soft, fontSize: 17, lineHeight: 24 }, strong = { color: t.ink, fontWeight: '600' as const };
  // An agent gave the name, so a page with it also says the address.
  const card = { gap: 16 }, name = told?.allow ? 'GitHub' : told?.name.replace(/-/g, ' ').replace(/^./, (one) => one.toUpperCase()), host = told && new URL(told.url).hostname;
  // A service sends a person who cancels back with nothing.
  const wrong = error || told?.wrong || (chosen === '' && !code && `Nothing is connected. To try again, continue to ${name}.`);
  const alert = !!wrong && <Text accessibilityRole="alert" style={{ color: t.bad, fontSize: 17, lineHeight: 24 }}>{wrong}</Text>;
  const replaces = told?.replaces && <Text style={detail}>This replaces the access of {told.replaces}. Widgets that read their {told.allow ? 'repositories' : 'account'} can stop.</Text>;
  const cancel = <Quiet text="Cancel" onPress={close} disabled={busy} />;
  return <Sheet>
    {told?.connected ? <View style={card}>
      <Title>{name} is connected</Title>
      {!!told.repositories && <Text style={detail}>Coconuts can read the issues and pull requests of {told.repositories === 1 ? 'one repository' : `${told.repositories} repositories`}.</Text>}
      <Text style={detail}>Go back to your agent. It can make the widget now.</Text>
      <Button text="Open Coconuts" onPress={close} />
    </View> : told?.waiting ? <View style={card}>
      <Title>An owner must allow it</Title>
      <Text style={detail}>GitHub sent your request to the owners of your organization. When one of them allows it, open the link of your agent again. It works for 7 days.</Text>
      <Button text="Open Coconuts" onPress={close} />
    </View> : !told || over ? error ? <View style={card}>
      <Title>The source is not connected</Title>
      <Text accessibilityRole="alert" style={detail}>{error}{over && ' Ask your agent for a new link.'}</Text>
      {!over && <Button text="Try Again" onPress={() => ask()} disabled={busy} />}
      <Button text="Open Coconuts" onPress={close} secondary={!over} />
    </View> : <View style={{ ...card, alignItems: 'center' }}>{loading}</View> : told.choices ? <View testID="source-choices" style={card}>
      <Title>Which account on GitHub?</Title>
      <Text style={detail}>Everyone in {told.company} can see what Coconuts reads there.</Text>
      {replaces}
      {told.choices.map((one) => <Button key={one.id} text={one.name} onPress={() => ask({ installation: one.id })} disabled={busy} />)}
      {alert}
      <Button text="Another Account" onPress={() => location.assign(told.other!)} disabled={busy} secondary />
      {cancel}
    </View> : told.allow || told.sign ? <View testID="source" style={card}>
      <Title>Let {told.company} read {name}</Title>
      <Text style={detail}>{told.by && <><Text style={strong}>{told.by}</Text> asked for this. </>}Widgets then stay up to date by themselves.</Text>
      <Text style={detail}>{told.allow ? `Coconuts can only read issues and pull requests, in repositories that you can open on GitHub. Everyone in ${told.company} can then see them.`
        : <>Coconuts reads from <Text style={strong}>{host}</Text> and changes nothing there. Anyone in {told.company} can make a widget from what your account can open, and everyone can see it.</>}</Text>
      {replaces}
      {alert}
      <Button text={busy ? `Opening ${name}…` : `Continue to ${name}`} onPress={() => ask({ go: true })} disabled={busy} />
      {cancel}
    </View> : <View testID="source" style={card}>
      <Title>Connect {name} to {told.company}</Title>
      <Text style={detail}>{told.by ? <><Text style={strong}>{told.by}</Text> asked for this. Continue only if you expected it.</> : 'Your agent asked for this.'} Your token goes to this address:</Text>
      <Text testID="source-url" selectable style={{ color: t.ink, fontSize: 17, lineHeight: 24, fontWeight: '600' }}>{told.url}</Text>
      <Text style={detail}>Everyone in {told.company} can see what the token can read. Use a read-only token for only what they may all see.</Text>
      {told.replaces && <Text style={detail}>This replaces the token of {told.replaces}.</Text>}
      {new URL(told.url).hostname === 'api.githubcopilot.com' && <Button text="Make a Token on GitHub" onPress={() => Linking.openURL(GITHUB)} secondary />}
      <TextInput testID="source-token" value={token} onChangeText={setToken} accessibilityLabel="Read-only token" placeholder="Paste the read-only token" placeholderTextColor={t.soft}
        secureTextEntry autoComplete="off" autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => { if (token.trim() && !busy) void ask({ token }); }}
        style={{ backgroundColor: t.faint, color: t.ink, borderRadius: 16, padding: 16, fontSize: 17 }} />
      {alert}
      <Button text={busy ? 'Connecting…' : 'Connect'} onPress={() => ask({ token })} disabled={busy || !token.trim()} />
      {cancel}
    </View>}
  </Sheet>;
}
