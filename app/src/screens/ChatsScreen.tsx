import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';

import { REVOKED, forgetPairing, watch, type Chat, type Live, type Pairing } from '../mac';
import { colors, insets, type } from '../theme';

// When a message came, as Chats shows it: the time today, the weekday this week, else the date.
const when = (iso: string, now: Date): string => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const days = (now.getTime() - at.getTime()) / 86400000;
  if (at.toDateString() === now.toDateString()) return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days < 6) return at.toLocaleDateString([], { weekday: 'long' });
  return at.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

// The one live screen of step 1: the chats of the member with the agents of the space, as the Mac has them now. Each
// change on the Mac ends the long poll of the phone, and the list reads again.
export function ChatsScreen({ pairing, onUnpaired }: { pairing: Pairing; onUnpaired: (why: string) => void }) {
  const c = colors(useColorScheme());
  const [live, setLive] = useState<Live>({ chats: null, error: '', connected: false });

  useEffect(() => watch(pairing, setLive, () => onUnpaired(REVOKED)), [pairing, onUnpaired]);

  const unpair = async () => {
    await forgetPairing();
    onUnpaired('');
  };
  const askUnpair = () => {
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(`Unpair from ${pairing.macName}?`)) void unpair();
      return;
    }
    Alert.alert(`Unpair from ${pairing.macName}?`, 'Pair again with a new code from your Mac.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unpair', style: 'destructive', onPress: () => void unpair() },
    ]);
  };

  const space = live.chats?.spaces[0];
  const rows: Chat[] = live.chats?.spaces.flatMap((s) => s.bot_directs) ?? [];
  const agentsWithoutChat = (space?.bots ?? []).filter((b) => !rows.some((r) => r.bot === b.id));
  const title = live.chats?.spaceName || space?.name || pairing.macName;
  const now = new Date(live.chats?.serverTime ?? Date.now());
  const banner = live.error !== '' ? live.error : !live.connected ? `Connecting to ${pairing.macName}…` : '';

  return (
    <View style={[styles.root, { backgroundColor: c.background }]}>
      <View style={styles.bar}>
        <Pressable accessibilityRole="button" onPress={askUnpair} style={({ pressed }) => [styles.barButton, { opacity: pressed ? 0.5 : 1 }]}>
          <Text style={[styles.link, { color: c.text }]}>Unpair</Text>
        </Pressable>
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: c.text }]} numberOfLines={1} testID="chats-title">{title}</Text>
      {banner !== '' && (
        <Text style={[styles.banner, { color: live.error ? c.danger : c.secondary, backgroundColor: c.surface }]} testID="chats-banner">{banner}</Text>
      )}
      {live.chats === null ? (
        <ActivityIndicator style={styles.root} color={c.secondary} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.bot}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          ItemSeparatorComponent={() => <View style={[styles.separator, { backgroundColor: c.separator }]} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: c.text }]}>No chats yet</Text>
              {agentsWithoutChat.length > 0 && (
                <Text style={[styles.emptyBody, { color: c.secondary }]}>{agentsWithoutChat.map((a) => a.name).join(', ')} can take a message.</Text>
              )}
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.row} testID="chat-row">
              <View style={[styles.avatar, { backgroundColor: c.face }]}>
                <Text style={[styles.avatarText, { color: c.onFace }]}>{item.bot_name.trim().slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={styles.rowBody}>
                <View style={styles.rowTop}>
                  <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>{item.bot_name}</Text>
                  <Text style={[styles.time, { color: c.secondary }]}>{when(item.last_message.created_at, now)}</Text>
                </View>
                <View style={styles.rowBottom}>
                  <Text style={[styles.preview, { color: c.secondary }]} numberOfLines={2}>
                    {item.typing ? 'Writing…' : `${item.last_message.this_mac ? 'You: ' : ''}${item.last_message.text}`}
                  </Text>
                  {item.unread > 0 && (
                    <View style={[styles.badge, { backgroundColor: c.accent }]}>
                      <Text style={[styles.badgeText, { color: c.onAccent }]}>{item.unread}</Text>
                    </View>
                  )}
                </View>
              </View>
            </View>
          )}
        />
      )}
    </View>
  );
}

// The face is 44 wide and the row starts at 20, so the hairline between two rows starts under the name, at 76.
const styles = StyleSheet.create({
  root: { flex: 1 },
  bar: { paddingTop: insets.top, paddingHorizontal: 8, minHeight: insets.top + 44, flexDirection: 'row', justifyContent: 'flex-end' },
  barButton: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  link: { fontSize: 17 },
  title: { ...type.largeTitle, paddingHorizontal: 20, paddingBottom: 8 },
  banner: { ...type.footnote, marginHorizontal: 20, marginBottom: 8, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, overflow: 'hidden' },
  list: { flex: 1 },
  listContent: { flexGrow: 1, paddingBottom: insets.bottom },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 76 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, paddingBottom: 120, gap: 6 },
  emptyTitle: { fontSize: 20, lineHeight: 25, fontWeight: '600', textAlign: 'center' },
  emptyBody: { ...type.subhead, textAlign: 'center' },
  row: { flexDirection: 'row', minHeight: 68, paddingHorizontal: 20, paddingVertical: 12, gap: 12, alignItems: 'center' },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '600' },
  rowBody: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  rowBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  name: { fontSize: 17, lineHeight: 22, fontWeight: '600', flexShrink: 1 },
  time: { ...type.subhead },
  preview: { ...type.subhead, flexShrink: 1 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 12, fontWeight: '700' },
});
